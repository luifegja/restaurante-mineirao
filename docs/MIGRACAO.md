# Migração para a VPS

Hoje: Cloudflare Pages (arquivos de `public/` + `functions/api/[[rota]].js`) com banco D1 (SQLite).
Destino: a VPS do cliente, que já tem Postgres, n8n, Evolution e Chatwoot.

O código já é o mesmo nos dois lados:
- `api/app.js` é um app Hono que roda no Cloudflare e em Node (`api/server.js`).
- `api/db.js` traduz o SQL para D1, SQLite ou Postgres; `api/schema.js` cria as tabelas e aplica as migrations no boot.
- `npm run test:pg` prova a API inteira em Postgres (PGlite) antes de qualquer virada.
- `api/server.js` aplica os mesmos cabeçalhos do Cloudflare lendo `public/_headers` (CSP do painel, nosniff, cache).

O Cloudflare continua no ar até a virada. Nada muda para o cliente até o passo 5.

> Este é o roteiro genérico. No nosso caso a VPS é o **prod-2**, com scripts próprios (banco, `.env`,
> publicação e volta de versão): [deploy/prod-2/LEIA-ME.md](../deploy/prod-2/LEIA-ME.md).

## 1. Banco no Postgres da VPS

Crie um banco e um usuário só do Mineirão no Postgres que já existe:

```sql
CREATE USER mineirao WITH PASSWORD 'troque-esta-senha';
CREATE DATABASE mineirao OWNER mineirao;
```

Não precisa rodar SQL de esquema: o app cria as tabelas e aplica as migrations sozinho ao subir.
(Se quiser o SQL para revisar: `npm run schema` gera `api/schema.pg.sql`.)

Alternativa: Postgres dedicado num container, com `docker compose --profile banco-proprio up -d` (ver `docker-compose.yml`).

## 2. Subir o app na VPS (banco vazio) e testar

```bash
git clone git@github.com:luifegja/restaurante-mineirao.git && cd restaurante-mineirao
cp .env.example .env     # DATABASE_URL, ADMIN_KEY, API_TOKEN, MESA_SECRET (copiar os mesmos do Cloudflare)
docker compose up -d --build
curl http://127.0.0.1:8788/api/saude      # {"ok":true,"banco":"ok"}
```

- Se o Postgres/n8n/Evolution estão em outra rede Docker, use o override:
  `REDE_VPS=<rede> docker compose -f docker-compose.yml -f deploy/docker-compose.rede-externa.yml up -d --build`.
- Sem Docker: Node 22.12+, `npm ci --omit=dev`, `npm start` com pm2 (`pm2 start api/server.js --name mineirao`) ou systemd.
- Proxy (Traefik/Nginx/Caddy que já atende os outros serviços): um host apontando para `127.0.0.1:8788`, com
  `X-Forwarded-For` e `CONFIAR_PROXY=1` no `.env`. Exemplos em `deploy/`.
- Para testar antes do DNS: um subdomínio de homologação (ex.: `novo.restaurantemineirao.com.br`).
  Rode o setup com um usuário de teste e o e2e: `npm run e2e -- https://novo... email senha ./prints`.
  Depois apague esse banco de teste (ou recrie o banco) antes de importar os dados reais.

**Mesma `MESA_SECRET`** (ou a mesma `ADMIN_KEY`, se a `MESA_SECRET` nunca foi definida): os QR das mesas
impressos são assinados com ela. Trocar a chave invalida os QR já impressos.

## 3. Trazer os dados do Cloudflare

No painel atual: *Mais → Backup → Exportar tudo* (ou `GET /api/admin/exportar` logado). O JSON tem cardápio,
fotos (base64), clientes, pedidos, cupons, configurações e o contador de pedidos.

Com o banco **vazio** (sem ter rodado `/api/setup`, que cria o cardápio de exemplo):

```bash
DONO_EMAIL=dona@exemplo.com DONO_SENHA=senha-nova npm run importar -- mineirao-2026-11-10.json
```

As senhas não saem na exportação: `DONO_EMAIL/DONO_SENHA` define a senha da dona; os demais redefinem na tela Equipe.
Os links de acompanhamento antigos continuam valendo (o token vai junto).

## 4. Integrações

- **Evolution**: `EVOLUTION_URL`, `EVOLUTION_KEY`, `EVOLUTION_INSTANCE` no `.env`. A API chama
  `POST {EVOLUTION_URL}/message/sendText/{EVOLUTION_INSTANCE}` com o header `apikey` e corpo `{number, text}`
  (Evolution v2). Se for v1, o corpo é `{number, textMessage:{text}}`: ajustar em `api/notificar.js`.
  No ato do pedido vai só "recebido" (sem texto livre do cliente); a confirmação completa vai quando a dona aceita.
- **n8n**: `WEBHOOK_URL` recebe `POST {evento, pedido, mensagem, loja}` a cada pedido novo e mudança de status,
  assinado em `X-Mineirao-Assinatura: sha256=<HMAC(WEBHOOK_SECRET, corpo)>`.
- **Atendente de IA**: `/api/v1/*` com `Authorization: Bearer API_TOKEN` (endpoints em *Mais → Integrações* no painel).
- **Chatwoot**: via n8n (criar conversa/nota a partir do webhook).

## 5. Virada

1. Exportar de novo no Cloudflare logo antes (para pegar os pedidos do dia), importar num banco recriado.
2. Apontar o DNS de `restaurantemineirao.com.br` (hoje no Cloudflare) para a VPS, ou manter o DNS no Cloudflare
   com proxy apontando para o IP da VPS.
3. Decidir o que fica público no domínio: hoje o `functions/_middleware.js` deixa só o site no domínio próprio
   (cardápio e painel só no pages.dev). Na VPS esse middleware não existe: o proxy ou o `server.js` precisam
   reproduzir a regra até o cliente validar os preços.
4. Atualizar *Configurações → Link do cardápio nos QR codes* no painel com a URL final antes de imprimir QR novos.
5. Desligar o projeto do Pages, ou deixar só o site lá.

## 6. Depois de no ar

- Backup diário: `deploy/backup.sh` no cron (instruções no arquivo).
- Logs: `docker compose logs -f mineirao`. Saúde: `/api/saude` (monitorar com o que a VPS já usa).
- Atualizar: `git pull && docker compose up -d --build` (as migrations rodam no boot).
