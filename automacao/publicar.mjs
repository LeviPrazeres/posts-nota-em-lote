// Publica no Instagram o que está em agenda.json e já venceu hoje (horário de Brasília).
// O registro em publicados.json é enviado ao repositório ANTES de cada publicação:
// se algo falhar no meio, o item não é repetido sozinho.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = dirname(fileURLToPath(import.meta.url));
const REGISTRO = join(PASTA, 'publicados.json');
const REPO = process.env.GITHUB_REPOSITORY || 'LeviPrazeres/posts-nota-em-lote';
const ESPERA_MS = Number(process.env.ESPERA_MS || 15000);
const TESTE = process.env.MODO !== 'publicar';
const TOKEN = (process.env.INSTAGRAM_TOKEN || '').trim();
// Tokens que começam com IG vêm do login antigo do Instagram; os demais, do Unified Login da Meta.
const LOGIN_ANTIGO = TOKEN.startsWith('IG');
const API = process.env.INSTAGRAM_API || `https://graph.${LOGIN_ANTIGO ? 'instagram' : 'facebook'}.com/v26.0`;

const lerJson = (arquivo) => JSON.parse(readFileSync(arquivo, 'utf8'));
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const git = (...args) => execFileSync('git', args, { cwd: PASTA, encoding: 'utf8' }).trim();

export function agoraEmBrasilia(data = new Date()) {
  const [dia, hora] = data.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).split(' ');
  return { dia, hora: hora.slice(0, 5) };
}

export function vencidos(itens, registro, { dia, hora }) {
  return itens.filter((i) => i.ativo && i.data === dia && i.hora <= hora && !registro[i.id]);
}

async function instagram(metodo, caminho, dados = {}) {
  const url = new URL(`${API}/${caminho}`);
  const opcoes = {
    method: metodo,
    headers: { Authorization: `Bearer ${TOKEN}` },
    signal: AbortSignal.timeout(60000),
  };
  if (metodo === 'GET') {
    for (const [k, v] of Object.entries(dados)) url.searchParams.set(k, v);
  } else {
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(dados);
  }
  const resposta = await fetch(url, opcoes);
  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok || corpo.error) {
    const e = corpo.error || {};
    const erro = new Error(e.error_user_msg || e.message || `Instagram respondeu ${resposta.status}`);
    if (e.code === 190) erro.message = 'O token do Instagram venceu ou é inválido. Gere outro e troque o segredo INSTAGRAM_TOKEN.';
    throw erro;
  }
  return corpo;
}

async function encontrarConta(esperada) {
  const contas = LOGIN_ANTIGO
    ? [await instagram('GET', 'me', { fields: 'user_id,username' })].map((c) => ({ id: c.user_id, username: c.username }))
    : (await instagram('GET', 'me/assigned_instagram_accounts', { fields: 'id,username' })).data || [];
  const conta = contas.find((c) => c.username === esperada);
  if (!conta) {
    const nomes = contas.map((c) => c.username).join(', ') || 'nenhuma conta';
    throw new Error(`O token dá acesso a ${nomes}, mas a agenda é de ${esperada}. Nada foi publicado.`);
  }
  return conta.id;
}

async function esperarPronto(id) {
  for (let i = 0; i < 40; i++) {
    const { status_code: situacao, status } = await instagram('GET', id, { fields: 'status_code,status' });
    if (situacao === 'FINISHED') return;
    if (situacao === 'ERROR' || situacao === 'EXPIRED') throw new Error(`O Instagram recusou a mídia: ${status || situacao}`);
    await esperar(ESPERA_MS);
  }
  throw new Error('O Instagram demorou demais para processar a mídia.');
}

const midia = (arquivo, base) =>
  arquivo.endsWith('.mp4') ? { video_url: base + arquivo } : { image_url: base + arquivo };

export async function preparar(item, conta, base) {
  const criar = async (dados) => {
    const { id } = await instagram('POST', `${conta}/media`, dados);
    await esperarPronto(id);
    return id;
  };
  const rotulo = item.ia ? { is_ai_generated: true } : {};
  const [primeiro] = item.arquivos;
  switch (item.tipo) {
    case 'story':
      return criar({ media_type: 'STORIES', ...midia(primeiro, base), ...rotulo });
    case 'imagem':
      return criar({ ...midia(primeiro, base), caption: item.legenda, ...rotulo });
    case 'reel':
      return criar({
        media_type: 'REELS', ...midia(primeiro, base), caption: item.legenda, share_to_feed: true,
        ...(item.capa ? { cover_url: base + item.capa } : {}), ...rotulo,
      });
    case 'carrossel': {
      const children = [];
      for (const arquivo of item.arquivos) {
        const video = arquivo.endsWith('.mp4') ? { media_type: 'VIDEO' } : {};
        children.push(await criar({ ...video, ...midia(arquivo, base), is_carousel_item: true }));
      }
      return criar({ media_type: 'CAROUSEL', children, caption: item.legenda, ...rotulo });
    }
    default:
      throw new Error(`Tipo desconhecido na agenda: ${item.tipo}`);
  }
}

function gravarRegistro(registro, mensagem) {
  writeFileSync(REGISTRO, JSON.stringify(registro, null, 2) + '\n');
  git('add', 'publicados.json');
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit', '-q', '-m', mensagem);
  try {
    git('push', '-q');
  } catch {
    git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'pull', '-q', '--rebase');
    git('push', '-q');
  }
}

async function github(caminho, dados) {
  const resposta = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${REPO}/${caminho}`, {
    method: dados ? 'POST' : 'GET',
    body: dados && JSON.stringify(dados),
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(30000),
  });
  if (!resposta.ok) throw new Error(`GitHub respondeu ${resposta.status}`);
  return resposta.json();
}

const issueAberta = async (titulo) =>
  (await github('issues?state=open&per_page=100')).find((i) => i.title === titulo);

// A menção ao dono do repositório é o que faz o GitHub mandar e-mail e notificação no celular.
const DONO = `@${REPO.split('/')[0]}`;

async function comentarAviso(texto) {
  const titulo = 'Avisos de publicação';
  const issue = await issueAberta(titulo)
    || await github('issues', { title: titulo, body: 'O robô comenta aqui a cada publicação. Deixe este aviso aberto.' });
  await github(`issues/${issue.number}/comments`, { body: texto });
}

async function avisarPublicacao(item, midiaId) {
  const { permalink } = await instagram('GET', midiaId, { fields: 'permalink' }).catch(() => ({}));
  const nome = { story: 'Story', imagem: 'Post', carrossel: 'Carrossel', reel: 'Vídeo' }[item.tipo];
  const resumo = item.legenda ? `\n\n> ${item.legenda.split('\n')[0]}` : '';
  const texto = `✅ ${DONO} ${nome} publicado às ${agoraEmBrasilia().hora} (agendado para ${item.hora}).`
    + `${resumo}${permalink ? `\n\n[Ver no Instagram](${permalink})` : ''}`;
  await comentarAviso(texto);
}

async function avisarFalha(falhas) {
  if (TESTE || !process.env.GITHUB_TOKEN) return;
  const titulo = 'A publicação automática falhou';
  // Um aviso aberto por vez, para não repetir a cada rodada.
  if (await issueAberta(titulo)) return;
  await github('issues', {
    title: titulo,
    body: `⚠️ ${DONO}\n\n${falhas.map((f) => `- ${f}`).join('\n')}\n\nFeche este aviso depois de resolver.`,
  });
}

async function principal() {
  if (process.env.MODO === 'aviso') {
    await comentarAviso(`🔔 ${DONO} Teste de aviso. Se você recebeu isto, está tudo certo.`);
    return console.log('Aviso de teste enviado.');
  }
  if (!TOKEN) throw new Error('Falta o segredo INSTAGRAM_TOKEN no repositório.');
  const { conta: esperada, itens } = lerJson(join(PASTA, 'agenda.json'));
  const registro = lerJson(REGISTRO);
  const agora = agoraEmBrasilia();

  // No teste, usa o próximo item de cada tipo, sem olhar a data nem se está ativo.
  const fila = TESTE
    ? Object.values(Object.fromEntries(itens.filter((i) => i.data >= agora.dia).reverse()
      .map((i) => [i.tipo + i.arquivos[0].slice(-4), i])))
    : vencidos(itens, registro, agora);
  if (!fila.length) return console.log(`Nada para publicar agora (${agora.dia} ${agora.hora}).`);

  const conta = await encontrarConta(esperada);
  const base = `https://raw.githubusercontent.com/${REPO}/${git('rev-parse', 'HEAD')}/`;
  const falhas = [];
  for (const item of fila) {
    try {
      const container = await preparar(item, conta, base);
      if (TESTE) {
        console.log(`✓ ${item.id}: o Instagram aceitou a mídia. Nada foi publicado.`);
        continue;
      }
      registro[item.id] = { situacao: 'publicando', em: new Date().toISOString() };
      try {
        gravarRegistro(registro, `Registra ${item.id} antes de publicar`);
      } catch (erro) {
        delete registro[item.id];
        throw new Error(`Não consegui gravar o registro, então não publiquei: ${erro.message}`);
      }
      const { id } = await instagram('POST', `${conta}/media_publish`, { creation_id: container });
      registro[item.id] = { situacao: 'publicado', em: new Date().toISOString(), midia: id };
      gravarRegistro(registro, `Publica ${item.id}`);
      console.log(`✓ ${item.id}: publicado.`);
      await avisarPublicacao(item, id).catch((e) => console.error(`Publicado, mas sem aviso: ${e.message}`));
    } catch (erro) {
      const extra = registro[item.id]?.situacao === 'publicando'
        ? ' Confira no Instagram se saiu: ele não será repetido sozinho.' : '';
      falhas.push(`${item.id}: ${erro.message}${extra}`);
    }
  }
  if (falhas.length) throw Object.assign(new Error(falhas.join('\n')), { falhas });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  principal().catch(async (erro) => {
    console.error(`✗ ${erro.message}`);
    process.exitCode = 1;
    await avisarFalha(erro.falhas || [erro.message]).catch((e) => console.error(`Não consegui abrir o aviso: ${e.message}`));
  });
}
