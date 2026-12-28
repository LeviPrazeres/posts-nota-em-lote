// Roda contra um Instagram e um GitHub de mentira: node --test automacao/publicar.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agoraEmBrasilia, vencidos } from './publicar.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const agenda = JSON.parse(readFileSync(join(AQUI, 'agenda.json'), 'utf8'));
const hoje = agoraEmBrasilia().dia;

async function rodar({ itens, modo = 'publicar', usuario = 'synexai_oficial', falhar = '', semPush = false, token = 'tok-123' }) {
  const raiz = mkdtempSync(join(tmpdir(), 'pub-'));
  const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  mkdirSync(join(raiz, 'r/automacao'), { recursive: true });
  git(raiz, 'init', '-q', '--bare', '-b', 'main', 'origem.git');
  const r = join(raiz, 'r');
  cpSync(join(AQUI, 'publicar.mjs'), join(r, 'automacao/publicar.mjs'));
  writeFileSync(join(r, 'automacao/agenda.json'), JSON.stringify({ conta: 'synexai_oficial', itens }));
  writeFileSync(join(r, 'automacao/publicados.json'), '{}');
  git(r, 'init', '-q', '-b', 'main');
  git(r, 'add', '.');
  git(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x');
  git(r, 'remote', 'add', 'origin', join(raiz, 'origem.git'));
  git(r, 'push', '-q', '-u', 'origin', 'main');
  if (semPush) git(r, 'remote', 'set-url', 'origin', join(raiz, 'nao-existe.git'));

  const chamadas = [];
  let n = 0;
  const servidor = createServer(async (req, res) => {
    let texto = '';
    for await (const p of req) texto += p;
    const url = new URL(req.url, 'http://x');
    chamadas.push({ metodo: req.method, caminho: url.pathname, corpo: texto && JSON.parse(texto) });
    const responder = (o, s = 200) => { res.writeHead(s); res.end(JSON.stringify(o)); };
    if (url.pathname.includes('/issues')) return falhar === 'aviso' ? responder({}, 500) : responder(req.method === 'GET' ? [] : { number: 1 });
    if (falhar === 'token') return responder({ error: { code: 190, message: 'x' } }, 400);
    if (url.pathname.endsWith('/me/assigned_instagram_accounts')) return responder({ data: [{ id: '9', username: usuario }] });
    if (url.pathname.endsWith('/me')) return responder({ user_id: '9', username: usuario });
    if (url.pathname.endsWith('/media_publish')) return falhar === 'publicar' ? responder({ error: { message: 'caiu' } }, 500) : responder({ id: 'm1' });
    if (url.pathname.endsWith('/media')) return responder({ id: `c${++n}` });
    return responder({ status_code: 'FINISHED' });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const local = `http://127.0.0.1:${servidor.address().port}`;
  const executar = () => new Promise((ok) => {
    const p = spawn(process.execPath, ['automacao/publicar.mjs'], {
      cwd: r,
      env: { PATH: process.env.PATH, HOME: raiz, INSTAGRAM_API: local, GITHUB_API_URL: local, GITHUB_TOKEN: 'g', INSTAGRAM_TOKEN: token, MODO: modo, ESPERA_MS: '1' },
    });
    let saida = '';
    p.stdout.on('data', (d) => { saida += d; });
    p.stderr.on('data', (d) => { saida += d; });
    p.on('close', (codigo) => ok({ codigo, saida }));
  });
  const primeira = await executar();
  const segunda = await executar();
  servidor.close();
  const publicacoes = chamadas.filter((c) => c.caminho.endsWith('/media_publish')).length;
  const criados = chamadas.filter((c) => c.caminho.endsWith('/media')).map((c) => c.corpo);
  const avisos = chamadas.filter((c) => c.metodo === 'POST' && c.caminho.endsWith('/issues'));
  const comentarios = chamadas.filter((c) => c.caminho.endsWith('/comments')).map((c) => c.corpo.body);
  const remoto = semPush ? null : JSON.parse(git(raiz, '--git-dir=origem.git', 'show', 'main:automacao/publicados.json'));
  return { primeira, segunda, publicacoes, criados, avisos, comentarios, remoto };
}

const deHoje = (id) => ({ ...agenda.itens.find((i) => i.id === id), data: hoje, hora: '00:00', ativo: true });

test('a agenda aponta para arquivos que existem e não repete ids', () => {
  assert.equal(new Set(agenda.itens.map((i) => i.id)).size, agenda.itens.length);
  for (const i of agenda.itens) {
    for (const a of [...i.arquivos, i.capa].filter(Boolean)) assert.ok(existsSync(join(AQUI, '..', a)), a);
    if (i.tipo !== 'story') assert.ok(i.legenda && i.legenda.length <= 2200);
  }
});

test('só vence o que é de hoje, já passou da hora, está ativo e não saiu', () => {
  const itens = [
    { id: 'a', ativo: true, data: '2027-01-05', hora: '12:00' },
    { id: 'b', ativo: false, data: '2027-01-05', hora: '10:00' },
    { id: 'c', ativo: true, data: '2027-01-04', hora: '12:00' },
  ];
  const agora = agoraEmBrasilia(new Date('2027-01-05T15:10:00Z'));
  assert.deepEqual(agora, { dia: '2027-01-05', hora: '12:10' });
  assert.deepEqual(vencidos(itens, {}, agora).map((i) => i.id), ['a']);
  assert.equal(vencidos(itens, {}, { dia: '2027-01-05', hora: '11:59' }).length, 0);
  assert.equal(vencidos(itens, { a: {} }, agora).length, 0);
});

test('publica cada tipo uma única vez, com o rótulo de IA no Reel', async () => {
  const r = await rodar({ itens: ['story-2027-01-01', 'feed-2027-01-27', 'feed-2027-01-28', 'feed-2027-01-29'].map(deHoje) });
  assert.equal(r.primeira.codigo, 0, r.primeira.saida);
  assert.equal(r.publicacoes, 4);
  assert.equal(r.criados.length, 9);
  assert.equal(r.criados.find((c) => c.media_type === 'REELS').is_ai_generated, true);
  assert.equal(r.criados.find((c) => c.media_type === 'CAROUSEL').children.length, 5);
  assert.ok(Object.values(r.remoto).every((v) => v.situacao === 'publicado'));
  assert.equal(r.comentarios.length, 4);
  assert.match(r.comentarios[0], /^✅ @LeviPrazeres Story publicado às \d\d:\d\d/);
});

test('aceita também o token do login antigo', async () => {
  const r = await rodar({ itens: [deHoje('story-2027-01-02')], token: 'IGAA-123' });
  assert.equal(r.primeira.codigo, 0, r.primeira.saida);
  assert.equal(r.publicacoes, 1);
});

test('no teste não publica nada', async () => {
  const r = await rodar({ itens: [deHoje('story-2027-01-01')], modo: 'teste' });
  assert.equal(r.primeira.codigo, 0, r.primeira.saida);
  assert.equal(r.criados.length, 2);
  assert.equal(r.publicacoes, 0);
});

test('o modo aviso só manda o aviso de teste', async () => {
  const r = await rodar({ itens: [deHoje('story-2027-01-02')], modo: 'aviso' });
  assert.equal(r.primeira.codigo, 0, r.primeira.saida);
  assert.equal(r.criados.length, 0);
  assert.match(r.comentarios[0], /Teste de aviso/);
});

test('se o aviso falhar, a publicação continua valendo', async () => {
  const r = await rodar({ itens: [deHoje('story-2027-01-02')], falhar: 'aviso' });
  assert.equal(r.primeira.codigo, 0, r.primeira.saida);
  assert.equal(r.publicacoes, 1);
  assert.equal(r.remoto['story-2027-01-02'].situacao, 'publicado');
});

test('falha ao publicar avisa e não repete', async () => {
  const r = await rodar({ itens: [deHoje('story-2027-01-02')], falhar: 'publicar' });
  assert.equal(r.primeira.codigo, 1);
  assert.equal(r.publicacoes, 1);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.remoto['story-2027-01-02'].situacao, 'publicando');
});

test('não publica com token vencido, conta errada ou registro sem gravar', async () => {
  for (const caso of [{ falhar: 'token' }, { usuario: 'outra' }, { semPush: true }]) {
    const r = await rodar({ itens: [deHoje('story-2027-01-02')], ...caso });
    assert.equal(r.primeira.codigo, 1);
    assert.equal(r.publicacoes, 0);
    assert.ok(!r.primeira.saida.includes('tok-123'));
  }
});
