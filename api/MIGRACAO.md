# Migração do sistema de cardápio para o servidor do cliente

Hoje a API roda no Cloudflare Pages (`functions/api/[[rota]].js` → `api/app.js`) com o banco D1 (SQLite).
O código já é portável: o mesmo app Hono roda em Node (`api/server.js`) e o SQL usa só o subconjunto
comum a SQLite e Postgres (adaptador em `api/db.js`).

## Passos no servidor (Postgres + Evolution + n8n + Chatwoot)

1. **Esquema no Postgres**
   ```bash
   npm run schema                      # gera api/schema.pg.sql (BLOB -> BYTEA)
   psql "$DATABASE_URL" -f api/schema.pg.sql
   ```
2. **Dados**: no painel, *Mais → Backup → Exportar tudo* (ou `GET /api/admin/exportar` logado). O JSON
   inclui as fotos (base64) e o contador de pedidos. Importar num banco vazio com:
   ```bash
   DATABASE_URL=postgres://... DONO_EMAIL=dona@x.com DONO_SENHA=segredo node api/importar.js mineirao-2026-11-03.json
   ```
   (`importar.js` roda o esquema e as migrations e faz os INSERTs tabela a tabela. Os `senha_hash` não vão
   na exportação: `DONO_EMAIL/DONO_SENHA` define a senha da dona; os demais redefinem na tela Equipe.)
3. **API em Node**
   ```bash
   npm install postgres @hono/node-server
   DATABASE_URL=postgres://... ADMIN_KEY=... API_TOKEN=... \
   EVOLUTION_URL=https://evo.seudominio EVOLUTION_KEY=... EVOLUTION_INSTANCE=mineirao \
   WEBHOOK_URL=https://n8n.seudominio/webhook/mineirao PORT=8788 node api/server.js
   ```
   Rodar com pm2 ou num container; colocar atrás do Nginx/Traefik em `restaurantemineirao.com.br/api/`
   (com `CONFIAR_PROXY=1` para o rate limit ler o IP do `X-Forwarded-For`). O `server.js` também serve a
   pasta `public/` (site, cardápio, painel), então o Pages pode ser desligado ou continuar servindo só o site.
   Adicionar os headers de `public/_headers` (CSP do painel, nosniff, X-Frame-Options) no proxy.
4. **Evolution**: a API chama `POST {EVOLUTION_URL}/message/sendText/{EVOLUTION_INSTANCE}` com o header
   `apikey`. Se o seu Evolution for v1, o corpo muda para `{number, textMessage:{text}}`; ajustar em `api/notificar.js`.
5. **n8n**: cada pedido novo e mudança de status dispara `POST WEBHOOK_URL` com `{evento, pedido, mensagem, loja}`,
   assinado no header `X-Mineirao-Assinatura: sha256=<HMAC(WEBHOOK_SECRET, corpo)>` quando o segredo existe.
   A atendente de IA usa `/api/v1/*` com `Authorization: Bearer API_TOKEN` (endpoints listados em *Mais → Integrações*).
6. **Chatwoot**: opcional, via n8n (criar conversa/nota com o pedido).
7. Trocar no `functions/_middleware.js` a lista `LIVRES` para liberar `/cardapio/`, `/pedido/`, `/admin/` e `/api/`
   no domínio próprio (quando os preços forem validados), e apagar a troca de links de `siteSemCardapio()`.

## O que NÃO muda
`public/cardapio/`, `public/pedido/`, `public/admin/` (chamam `../api/...` relativo), `api/app.js` e as regras.
