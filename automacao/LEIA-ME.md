# Publicação automática no Instagram

O workflow `Publicar no Instagram` roda a cada 15 minutos, das 9h às 21h de Brasília, e publica o que está em `agenda.json` com `"ativo": true`, data de hoje e hora já vencida.

- `agenda.json`: o que sai, quando e com qual legenda. Tipos: `story`, `imagem`, `carrossel`, `reel`. `"ia": true` liga o rótulo de IA.
- `publicados.json`: registro do que já saiu. Evita repetição. Um item `"publicando"` falhou no meio: confira no Instagram e, se não saiu, apague a linha dele.
- Item que passou do dia não é publicado depois.
- Imagens em JPEG; Stories em vídeo com até 60 segundos.

Configuração no GitHub, em Settings > Secrets and variables > Actions:

- segredo `INSTAGRAM_TOKEN`: a chave da Meta. Nunca coloque a chave em um arquivo.
- variável `PUBLICAR`: `sim` liga a publicação; qualquer outro valor desliga.

Para testar sem publicar: Actions > Publicar no Instagram > Run workflow > `teste`.

Avisos: a cada publicação o robô comenta na issue "Avisos de publicação" e menciona o dono do repositório. Se algo falhar, abre a issue "A publicação automática falhou". Para testar o aviso: Run workflow > `aviso`.

Testes do script: `node --test automacao/publicar.test.mjs`
