#!/usr/bin/env bash
# Parte do deploy/prod-2/ia-n8n.sh que roda NO prod-2 (vai dentro do pacote, como root). Não rodar à mão.
#   $1 = importar | listar | ativar | desativar
# Segredo nenhum aparece na tela: o API_TOKEN só entra no arquivo de credenciais (600, apagado no fim) e o
# token dos webhooks só no caminho dos workflows. Todo docker exec -i tem a sua própria entrada (armadilha
# do "bash -s": sem isso ele come o resto do script).
set -euo pipefail
MODO="${1:-importar}"
D="$(cd "$(dirname "$0")" && pwd)"
limpa() { rm -rf "$D"; docker exec infra-n8n rm -rf /tmp/mn-ia-imp </dev/null >/dev/null 2>&1 || true; }
trap limpa EXIT
cd /opt/mineirao
[[ -f .env ]] || { echo "/opt/mineirao/.env não existe (deploy/prod-2/instala.sh antes)" >&2; exit 1; }

ler() { sed -n "s/^$1=//p" .env | tail -1; }
poe() { # grava uma variável que ainda não tem valor; nunca sobrescreve
  if grep -q "^$1=." .env; then return 0; fi
  sed -i "/^$1=\$/d" .env
  printf '%s=%s\n' "$1" "$2" >> .env
  echo "  + $1 gravado no /opt/mineirao/.env"
}
estado() {
  docker exec -i infra-postgres psql -U postgres -d n8n -At -F ' · ' <<'SQL' | grep -v '^SET$'
SET default_transaction_read_only = on;
SELECT name, CASE WHEN active THEN 'ATIVO' ELSE 'inativo' END FROM workflow_entity WHERE id LIKE 'mineiraoIA%' ORDER BY name;
SQL
}
filtra() { grep -viE 'deprecat|permissions|^\s*$|license sdk|N8N_|There are' | tail -"${1:-3}" || true; }
chave_api() { [[ -n "$(ler N8N_API_KEY)" ]]; }

case "$MODO" in
  listar)
    echo "Workflows da IA no n8n do prod-2:"; estado || true
    ;;
  importar)
    poe IA_WEBHOOK_TOKEN "$(openssl rand -hex 24)"
    poe N8N_URL "http://infra-n8n:5678"
    chmod 600 .env
    ativos="$(estado | grep -c '· ATIVO' || true)"
    export API_TOKEN="$(ler API_TOKEN)" IA_WEBHOOK_TOKEN="$(ler IA_WEBHOOK_TOKEN)"
    [[ -n "$API_TOKEN" ]] || { echo "API_TOKEN vazio no .env" >&2; exit 1; }
    ( umask 077; python3 "$D/build/prepara_importacao.py" --exports "$D/exports" --saida "$D/imp" )
    unset API_TOKEN IA_WEBHOOK_TOKEN
    tar -C "$D/imp" -cf - . | docker exec -i infra-n8n sh -c 'umask 077; rm -rf /tmp/mn-ia-imp; mkdir -p /tmp/mn-ia-imp && tar -C /tmp/mn-ia-imp -xf -'
    echo "--- credenciais (mineirao-api e mineirao-llm):"
    docker exec infra-n8n n8n import:credentials --input=/tmp/mn-ia-imp/credenciais.json </dev/null 2>&1 | filtra 2
    if [[ "$ativos" -gt 0 ]]; then
      # a CLI desativa o que importa: com fluxo ativo, atualizar só pela API (que mantém ativo)
      if ! chave_api; then
        echo "Há $ativos fluxo(s) da IA ATIVO(s): importar pela CLI desligaria todos. Crie uma chave em n8n → Settings → n8n API," >&2
        echo "grave com deploy/prod-2/ia-chave.sh --n8n e rode de novo." >&2
        exit 1
      fi
      echo "--- workflows (pela API do n8n, mantendo os ativos):"
      N8N_API_KEY="$(ler N8N_API_KEY)" python3 "$D/build/api_n8n.py" atualizar "$D/imp/workflows"
    else
      echo "--- workflows (pela CLI do n8n; entram DESATIVADOS):"
      docker exec infra-n8n n8n import:workflow --separate --input=/tmp/mn-ia-imp/workflows </dev/null 2>&1 | filtra 3
    fi
    echo "--- no n8n agora:"; estado
    echo "IA_WEBHOOK_TOKEN e N8N_URL valem para o painel na próxima publicação (deploy/prod-2/publica.sh)."
    ;;
  ativar|desativar)
    if ! chave_api; then
      echo "Sem N8N_API_KEY no .env (deploy/prod-2/ia-chave.sh --n8n), ${MODO} é pela tela do n8n: abra cada fluxo \"mineirao - …\" e use o botão Publish/Unpublish." >&2
      echo "Ordem para ativar: ERR, 11, 03, 10, 13 e por último 01 (desativar: ao contrário)." >&2
      exit 1
    fi
    N8N_API_KEY="$(ler N8N_API_KEY)" python3 "$D/build/api_n8n.py" "$MODO"
    echo "--- no n8n agora:"; estado
    ;;
  *) echo "modo desconhecido: $MODO" >&2; exit 1 ;;
esac
