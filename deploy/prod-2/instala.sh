#!/usr/bin/env bash
# deploy/prod-2/instala.sh — prepara o prod-2 para o Mineirão. Roda uma vez; rodar de novo não
# estraga nada (só completa o que faltar).
#
#   1. pasta /opt/mineirao (root, 700)
#   2. papel e banco "mineirao" no Postgres da infra, isolado (REVOKE CONNECT ... FROM PUBLIC)
#   3. /opt/mineirao/.env (600) com os segredos gerados LÁ: nunca viajam, nunca são impressos.
#      Valor que já existe nunca é trocado (senha do banco e MESA_SECRET quebrariam o que está no ar).
#
# Não cria a dona nem o cardápio: isso é o /api/setup (banco novo) ou o npm run importar (dados do
# Cloudflare). Ver deploy/prod-2/LEIA-ME.md.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
. "$AQUI/_alvo.sh"

roda_script <<'NO_SERVIDOR'
set -euo pipefail
docker inspect -f '{{.State.Health.Status}}' infra-postgres 2>/dev/null | grep -qx healthy \
  || { echo "O infra-postgres não está saudável: confira a infra antes (infra-prod-2/scripts/confere.sh)." >&2; exit 1; }

install -d -m 700 /opt/mineirao
cd /opt/mineirao
touch .env && chmod 600 .env
tem() { grep -q "^$1=." .env; }
poe() { tem "$1" || { sed -i "/^$1=\$/d" .env; echo "$1=$2" >> .env; }; }   # nunca sobrescreve valor
hex() { openssl rand -hex "$1"; }
psql_infra() { docker exec -i infra-postgres psql -U postgres -v ON_ERROR_STOP=1 -qtA "$@"; }

if ! tem DATABASE_URL; then
  # </dev/null: este script chega pela entrada padrão (bash -s); um "docker exec -i" sem entrada própria
  # engoliria o resto do script (aconteceu na primeira instalação, em 10/11)
  if [ -n "$(psql_infra -c "SELECT 1 FROM pg_roles WHERE rolname = 'mineirao'" </dev/null)" ]; then
    echo "O papel mineirao já existe no Postgres, mas o .env não tem DATABASE_URL." >&2
    echo "Não troco senha de papel existente: resolva à mão." >&2
    exit 1
  fi
  SENHA="$(hex 24)"
  # senha pela entrada padrão do psql, não pela linha de comando (não aparece em ps nem no histórico)
  psql_infra <<SQL
CREATE ROLE mineirao LOGIN PASSWORD '$SENHA';
CREATE DATABASE mineirao OWNER mineirao;
REVOKE CONNECT ON DATABASE mineirao FROM PUBLIC;
SQL
  poe DATABASE_URL "postgres://mineirao:$SENHA@infra-postgres:5432/mineirao"
  echo "banco mineirao criado"
fi

poe ADMIN_KEY "$(hex 24)"
poe API_TOKEN "$(hex 24)"
poe MESA_SECRET "$(hex 24)"
grep -q '^DOMINIO=' .env || echo 'DOMINIO=restaurantemineirao.com.br' >> .env
grep -q '^CARDAPIO_LIBERADO=' .env || echo 'CARDAPIO_LIBERADO=0' >> .env
grep -q '^EVOLUTION_URL=' .env || cat >> .env <<'ENV'
# WhatsApp automático: preencher quando existir a instância do Mineirão na Evolution da infra
# (EVOLUTION_URL=http://infra-evolution:8080, a apikey DA INSTÂNCIA, nunca a global)
EVOLUTION_URL=
EVOLUTION_KEY=
EVOLUTION_INSTANCE=
# Automações no n8n da infra (ex.: http://infra-n8n:5678/webhook/mineirao)
WEBHOOK_URL=
WEBHOOK_SECRET=
ENV
chmod 600 .env
echo "prod-2 pronto para o Mineirão: /opt/mineirao/.env ($(grep -c '^[A-Z_]*=.' .env) valores preenchidos)"
NO_SERVIDOR
