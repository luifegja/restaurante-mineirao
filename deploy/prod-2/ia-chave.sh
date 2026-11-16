#!/usr/bin/env bash
# deploy/prod-2/ia-chave.sh — grava a chave da OpenAI da IA (OPENAI_API_KEY) no /opt/mineirao/.env do prod-2.
# Interativo, para uma pessoa rodar: a chave é digitada sem aparecer na tela e vai pela entrada padrão do SSH
# (não passa por argumento, histórico, chat nem git). A chave fica SÓ na API do Mineirão: o n8n fala com o proxy
# dela (credencial mineirao-llm) e nunca vê a chave. Para valer, o contêiner precisa ser recriado (o script pergunta).
#
#   deploy/prod-2/ia-chave.sh
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
. "$AQUI/_alvo.sh"
[[ -t 0 ]] || { echo "Rode num terminal (a chave é digitada)." >&2; exit 1; }

tem="$(no_servidor "grep -c '^OPENAI_API_KEY=.' /opt/mineirao/.env || true" </dev/null)"
if [[ "$tem" != 0 ]]; then
  read -rp "Já existe uma OPENAI_API_KEY no prod-2. Trocar? [s/N] " r
  [[ "$r" =~ ^[sS]$ ]] || { echo "Nada mudou."; exit 0; }
fi
read -rsp "Cole a chave da OpenAI (não aparece na tela) e tecle Enter: " CHAVE; echo
[[ "$CHAVE" =~ ^sk-[A-Za-z0-9_-]{20,}$ ]] || { echo "Isso não parece uma chave da OpenAI (começa com sk-)." >&2; exit 1; }

printf '%s\n' "$CHAVE" | no_servidor 'set -e; cd /opt/mineirao; IFS= read -r K; tmp=$(mktemp .env.XXXXXX); grep -v "^OPENAI_API_KEY=" .env > "$tmp" || true; printf "OPENAI_API_KEY=%s\n" "$K" >> "$tmp"; chmod 600 "$tmp"; mv "$tmp" .env; echo "OPENAI_API_KEY gravada no /opt/mineirao/.env"'
unset CHAVE

read -rp "Recriar o mineirao-web agora para a chave valer (uns 10 s fora do ar)? [s/N] " r
if [[ "$r" =~ ^[sS]$ ]]; then
  no_servidor 'cd /opt/mineirao && docker compose up -d && sleep 8 && docker inspect -f "{{.State.Health.Status}}" mineirao-web' </dev/null
else
  echo "Vale na próxima publicação (deploy/prod-2/publica.sh) ou com: cd /opt/mineirao && docker compose up -d"
fi
