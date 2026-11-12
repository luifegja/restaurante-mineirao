#!/usr/bin/env bash
# Ensaio dos workflows da IA de ponta a ponta, num n8n DESCARTÁVEL (mesma versão do prod-2), nesta máquina.
# Nada de produção é tocado: rede docker própria (mn-ia-ensaio), contêineres mn-ensaio-*, volume próprio,
# Evolution e OpenAI de mentira (testes/n8n/mock.mjs). Tudo é apagado no fim (mesmo com erro).
#
#   bash testes/n8n/roda.sh            # gera os exports, sobe, importa, ativa, roda testes/n8n/e2e.mjs, derruba
#   MANTER=1 bash testes/n8n/roda.sh   # deixa tudo de pé no fim para investigar (apague com: bash testes/n8n/roda.sh --limpar)
set -euo pipefail
cd "$(dirname "$0")/../.."
REDE=mn-ia-ensaio
VOL=mn-ensaio-n8n-dados
N8N_IMG=n8nio/n8n:2.45.3
NODE_IMG=node:22.23.4-bookworm-slim
TOK_API=ensaio-api-token-0123456789
TOK_WH=ensaio-webhook-token-0123456789
CHAVE_N8N=ensaio-chave-de-cifra-0123456789abcdef
TMP=$(mktemp -d)

limpar() {
  docker rm -f mn-ensaio-n8n mn-ensaio-web mn-ensaio-mock mn-ensaio-e2e >/dev/null 2>&1 || true
  docker volume rm $VOL >/dev/null 2>&1 || true
  docker network rm $REDE >/dev/null 2>&1 || true
}
if [[ "${1:-}" == --limpar ]]; then limpar; echo "ensaio apagado"; exit 0; fi
fim() { rm -rf "$TMP"; if [[ "${MANTER:-}" == 1 ]]; then echo "MANTER=1: contêineres mn-ensaio-* de pé"; else limpar; fi; }
trap fim EXIT
limpar

echo "== exports"
python3 n8n/build/gera_exports.py >/dev/null

echo "== rede e simulador (Evolution + OpenAI de mentira)"
docker network create $REDE >/dev/null
docker run -d --name mn-ensaio-mock --network $REDE --network-alias evolution-falsa \
  -v "$PWD/testes/n8n:/t:ro" -e ECO_WEBHOOK="http://mn-ensaio-n8n:5678/webhook/mineirao-whatsapp/$TOK_WH" \
  $NODE_IMG node /t/mock.mjs >/dev/null

echo "== API do Mineirão (SQLite descartável), com o nome que os workflows usam: mineirao-web"
docker run -d --name mn-ensaio-web --network $REDE --network-alias mineirao-web -v "$PWD:/app:ro" -w /app \
  -e PORT=8788 -e SQLITE_ARQUIVO=/tmp/ensaio.db -e ADMIN_KEY=ensaio-admin -e API_TOKEN=$TOK_API \
  -e EVOLUTION_URL=http://evolution-falsa:9000 -e EVOLUTION_KEY=chave-da-instancia-falsa -e EVOLUTION_INSTANCE=mineirao \
  -e WHATSAPP_AUTOMATICO=0 -e OPENAI_API_KEY=sk-ensaio -e OPENAI_BASE_URL=http://evolution-falsa:9000/v1 \
  -e IA_WEBHOOK_TOKEN=$TOK_WH -e N8N_URL=http://mn-ensaio-n8n:5678 \
  $NODE_IMG node api/server.js >/dev/null

echo "== n8n: importa credenciais e workflows pela CLI (como no prod-2) e ativa (só aqui, no descartável)"
API_TOKEN=$TOK_API IA_WEBHOOK_TOKEN=$TOK_WH python3 n8n/build/prepara_importacao.py --exports n8n/exports --saida "$TMP/imp" --legivel
chmod 755 "$TMP" "$TMP/imp" "$TMP/imp/workflows"
docker volume create $VOL >/dev/null
N8N_ENV=(-e N8N_ENCRYPTION_KEY=$CHAVE_N8N -e N8N_RUNNERS_ENABLED=true -e GENERIC_TIMEZONE=America/Sao_Paulo -e TZ=America/Sao_Paulo
  -e WEBHOOK_URL=http://mn-ensaio-n8n:5678/ -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_PERSONALIZATION_ENABLED=false -e NODE_FUNCTION_ALLOW_BUILTIN=zlib)
cli() { docker run --rm --network none -v $VOL:/home/node/.n8n -v "$TMP/imp:/imp:ro" "${N8N_ENV[@]}" --entrypoint n8n $N8N_IMG "$@" 2>&1 | grep -v -E "^(Permissions|Deprecation|$)" | tail -3; }
cli import:credentials --input=/imp/credenciais.json
cli import:workflow --separate --input=/imp/workflows
for id in mineiraoIAwfERR0 mineiraoIAwf0011 mineiraoIAwf0003 mineiraoIAwf0010 mineiraoIAwf0013 mineiraoIAwf0001; do cli publish:workflow --id=$id; done
docker run -d --name mn-ensaio-n8n --network $REDE -v $VOL:/home/node/.n8n "${N8N_ENV[@]}" $N8N_IMG >/dev/null

echo "== esperando a API e o n8n"
for i in $(seq 1 90); do
  if docker run --rm --network $REDE $NODE_IMG node -e "Promise.all([fetch('http://mineirao-web:8788/api/saude'),fetch('http://mn-ensaio-n8n:5678/healthz')]).then(r=>process.exit(r.every(x=>x.ok)?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then break; fi
  sleep 2
done
docker logs mn-ensaio-n8n 2>&1 | grep -iE "activated|error|warn" | head -20 || true

echo "== e2e"
set +e
docker run --name mn-ensaio-e2e --network $REDE -v "$PWD/testes/n8n:/t:ro" \
  -e API=http://mineirao-web:8788/api -e N8N=http://mn-ensaio-n8n:5678 -e MOCK=http://evolution-falsa:9000 \
  -e TOK_WH=$TOK_WH -e ADMIN_KEY=ensaio-admin $NODE_IMG node /t/e2e.mjs
rc=$?
set -e
if [[ $rc != 0 ]]; then
  echo "== falhou: últimas linhas do n8n e da API"
  docker logs --tail 40 mn-ensaio-n8n 2>&1 | tail -40
  docker logs --tail 20 mn-ensaio-web 2>&1 | tail -20
fi
exit $rc
