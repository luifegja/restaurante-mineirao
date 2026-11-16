#!/usr/bin/env bash
# deploy/prod-2/ia-chave.sh — grava uma chave da IA no /opt/mineirao/.env do prod-2.
# Interativo, para uma pessoa rodar: a chave é digitada sem aparecer na tela e vai pela entrada padrão do SSH
# (não passa por argumento, histórico, chat nem git).
#
#   deploy/prod-2/ia-chave.sh          OPENAI_API_KEY. Fica SÓ na API do Mineirão: o n8n fala com o proxy dela
#                                      (credencial mineirao-llm) e nunca vê a chave. Para valer, o contêiner precisa
#                                      ser recriado (o script pergunta).
#   deploy/prod-2/ia-chave.sh --n8n    N8N_API_KEY (n8n → Settings → n8n API → Create an API key). Só os scripts a
#                                      usam, no servidor: ia-n8n.sh --ativar/--desativar e atualizar fluxos ativos.
#                                      Não precisa recriar nada.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
. "$AQUI/_alvo.sh"
[[ -t 0 ]] || { echo "Rode num terminal (a chave é digitada)." >&2; exit 1; }

case "${1:-}" in
  "")    VAR=OPENAI_API_KEY; NOME="da OpenAI"; FORMATO='^sk-[A-Za-z0-9_-]{20,}$'; DICA="começa com sk-"; RECRIAR=1 ;;
  --n8n) VAR=N8N_API_KEY; NOME="de API do n8n"; FORMATO='^eyJ[A-Za-z0-9_.-]{20,}$'; DICA="começa com eyJ"; RECRIAR=0 ;;
  *) sed -n '2,11p' "$0"; exit 1 ;;
esac

tem="$(no_servidor "grep -c '^$VAR=.' /opt/mineirao/.env || true" </dev/null)"
if [[ "$tem" != 0 ]]; then
  read -rp "Já existe uma $VAR no prod-2. Trocar? [s/N] " r
  [[ "$r" =~ ^[sS]$ ]] || { echo "Nada mudou."; exit 0; }
fi
read -rsp "Cole a chave $NOME (não aparece na tela) e tecle Enter: " CHAVE; echo
[[ "$CHAVE" =~ $FORMATO ]] || { echo "Isso não parece uma chave $NOME ($DICA)." >&2; exit 1; }

printf '%s\n' "$CHAVE" | no_servidor "set -e; cd /opt/mineirao; IFS= read -r K; tmp=\$(mktemp .env.XXXXXX); grep -v '^$VAR=' .env > \"\$tmp\" || true; printf '$VAR=%s\n' \"\$K\" >> \"\$tmp\"; chmod 600 \"\$tmp\"; mv \"\$tmp\" .env; echo '$VAR gravada no /opt/mineirao/.env'"
unset CHAVE

[[ "$RECRIAR" == 1 ]] || exit 0
read -rp "Recriar o mineirao-web agora para a chave valer (uns 10 s fora do ar)? [s/N] " r
if [[ "$r" =~ ^[sS]$ ]]; then
  no_servidor 'cd /opt/mineirao && docker compose up -d && sleep 8 && docker inspect -f "{{.State.Health.Status}}" mineirao-web' </dev/null
else
  echo "Vale na próxima publicação (deploy/prod-2/publica.sh) ou com: cd /opt/mineirao && docker compose up -d"
fi
