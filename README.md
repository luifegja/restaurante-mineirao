# Restaurante Mineirão

> **PROJETO DESATIVADO EM 07/12/2026** (o contrato com o restaurante terminou). Tudo foi tirado do ar no prod-2:
> webhook da IA desligado, WhatsApp do restaurante deslogado da Evolution, `mineirao-web` e a stack inteira do
> prod-2 parados (`docker compose down`, volumes mantidos até o servidor ser cancelado). Cópia final do banco
> (44 pedidos, 36 clientes) só no advotrack-prod, em `/root/arquivo/mineirao-2026-12-07/` (root, 600; sem `.env`).
> Ficam com o Vítor e o Luiz, nos painéis: cancelar o servidor na Hetzner (projeto `clinitrack`), apagar o projeto
> Pages `restaurante-mineirao`, o D1 `mineirao` e o KV na Cloudflare e os registros A do domínio. Não publicar mais nada.

Site, cardápio online com pedidos, painel da dona e API do **Restaurante Mineirão** (comida mineira, Enseada, Guarujá/SP).
Projeto da L.F Consultoria e Sistemas.

| O quê | Onde (hoje) |
|---|---|
| Site institucional | https://restaurantemineirao.com.br |
| Cardápio online | https://restaurante-mineirao.pages.dev/cardapio/ |
| Painel da dona | https://restaurante-mineirao.pages.dev/admin/ |
| Acompanhamento do pedido | `/pedido/?c=MN-0001&k=<token>` |
| API | `/api/*` (pública, painel e `/api/v1/*` para IA/n8n) |

Hoje tudo roda no **Cloudflare Pages + D1**. O destino é a **VPS do cliente** (Node + Postgres, ao lado de n8n, Evolution e Chatwoot). O mesmo código roda nos dois: ver [docs/MIGRACAO.md](docs/MIGRACAO.md).
Quem está chegando agora: comece por [docs/HANDOFF.md](docs/HANDOFF.md).

## Rodar na sua máquina (3 comandos)

Precisa de Node 22.12 ou mais novo.

```bash
npm ci
cp .env.example .env      # pode deixar quase tudo vazio para desenvolver
npm run dev:node          # http://localhost:8788  (SQLite em api/local.db, recarrega ao salvar)
```

Na primeira vez, instale o banco com o cardápio de exemplo e crie a dona (use a `ADMIN_KEY` que você pôs no `.env`):

```bash
curl -X POST http://localhost:8788/api/setup -H "x-key: SUA_ADMIN_KEY" -H "content-type: application/json" \
  -d '{"email":"voce@exemplo.com","senha":"uma-senha","nome":"Seu nome"}'
```

Depois entre em http://localhost:8788/admin/.

## Testes

```bash
npm test          # API inteira em SQLite (node:sqlite em memória)
npm run test:pg   # a mesma bateria em Postgres embutido (PGlite), pelo adaptador da VPS
npm run e2e -- http://localhost:8788 email senha ./prints   # telas com Playwright (cria pedidos de teste)
```

Rode `npm test` e `npm run test:pg` antes de subir qualquer mudança na API.

## Mapa do repositório

```
api/            API (Hono) — app.js (rotas), pedidos.js (regras), config.js, auth.js, notificar.js,
                relatorios.js, limites.js (rate limit), schema.js (esquema + migrations), db.js (D1/SQLite/Postgres),
                server.js (entrada Node/VPS), importar.js (migração de dados)
functions/      entrada do Cloudflare Pages (functions/api/[[rota]].js) e o middleware do domínio
public/         tudo que é servido: site (/), cardápio, painel (admin/), acompanhamento (pedido/),
                páginas internas (proposta, contrato, checklist, design system) e assets/
deploy/         exemplos de proxy (Caddy, Nginx), rede Docker externa e backup do Postgres
docs/           MIGRACAO.md (virada para a VPS) e HANDOFF.md (estado do projeto)
testes/         teste ponta a ponta das telas (Playwright)
pecas/, videos/ pipeline de peças e vídeos do Instagram (Python; requirements.txt; opcional)
midia/          fotos e logo de origem (brutos pesados ficam fora do git)
```

## Rodar na VPS

A VPS do projeto é o **prod-2**: instalação, publicação (`deploy/prod-2/publica.sh`) e DNS em
[deploy/prod-2/LEIA-ME.md](deploy/prod-2/LEIA-ME.md). O roteiro abaixo é o genérico, para qualquer VPS.

```bash
cp .env.example .env              # DATABASE_URL do Postgres, ADMIN_KEY, API_TOKEN etc.
docker compose up -d --build      # app em 127.0.0.1:8788, com healthcheck em /api/saude
```

Sem Docker: `npm ci --omit=dev && npm start` (com pm2 ou systemd). Detalhes, rede compartilhada com n8n/Evolution, proxy e backup: [docs/MIGRACAO.md](docs/MIGRACAO.md).

## Regras do projeto

- [CLAUDE.md](CLAUDE.md): arquitetura, convenções e regras do cliente (vale para pessoas e para o Claude Code).
- [design-system.md](design-system.md): marca "Trem Bão", cores, tipografia e voz.
- Segredos só no `.env` da VPS e nos secrets do Cloudflare. Nunca no git.
- Commits em português, mensagem dizendo o porquê. Trabalho em branch + pull request para a `main`.
