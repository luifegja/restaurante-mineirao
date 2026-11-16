#!/usr/bin/env bash
# deploy/prod-2/ia-webhook.sh — liga (ou desliga) a entrega das mensagens do WhatsApp para o n8n.
#
#   deploy/prod-2/ia-webhook.sh            liga: a Evolution manda cada mensagem (MESSAGES_UPSERT) para o fluxo 01
#   deploy/prod-2/ia-webhook.sh --ver      mostra se está ligado (sem mostrar o endereço, que tem o token)
#   deploy/prod-2/ia-webhook.sh --desligar desliga a entrega (as conversas param de chegar no painel)
#
# Ligar o webhook NÃO faz a IA responder ninguém: com a chave geral desligada (painel → Atendente de IA), as
# mensagens só ficam registradas em Conversas. Usa a chave DA INSTÂNCIA (EVOLUTION_KEY do .env do Mineirão),
# nunca a global. Recusa ligar se o fluxo 01 não estiver ativo no n8n (a Evolution receberia 404 a cada mensagem).
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
. "$AQUI/_alvo.sh"
case "${1:-}" in "") MODO=ligar ;; --ver) MODO=ver ;; --desligar) MODO=desligar ;; *) sed -n '2,10p' "$0"; exit 1 ;; esac
envia_arquivo "$AQUI/ia-webhook-remoto.sh" /tmp/mineirao-ia-webhook.sh
no_servidor "bash /tmp/mineirao-ia-webhook.sh $MODO; r=\$?; rm -f /tmp/mineirao-ia-webhook.sh; exit \$r"
