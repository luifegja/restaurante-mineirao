#!/usr/bin/env bash
# deploy/prod-2/ia-n8n.sh — fluxos da IA do WhatsApp no n8n do prod-2 (docs/IA.md, "Como ligar").
#
#   deploy/prod-2/ia-n8n.sh              importa/atualiza credenciais e workflows (os n8n/exports deste commit)
#   deploy/prod-2/ia-n8n.sh --listar     mostra os fluxos "mineirao - …" e se estão ativos
#   deploy/prod-2/ia-n8n.sh --ativar     ativa na ordem certa (precisa de N8N_API_KEY no .env; sem ela, pela tela do n8n)
#   deploy/prod-2/ia-n8n.sh --desativar  desativa (01 primeiro: para de entrar mensagem)
#
# Primeira vez: pela CLI do n8n (mantém os ids fixos dos exports; tudo entra DESATIVADO). Depois de ativar,
# atualizar é pela API pública do n8n (a CLI desativaria): crie a chave em n8n → Settings → n8n API e grave
# N8N_API_KEY com deploy/prod-2/ia-chave.sh --n8n. Gera IA_WEBHOOK_TOKEN e N8N_URL no .env se faltarem (nunca troca).
# Nada aqui liga a IA para os clientes: isso é o webhook da Evolution (ia-webhook.sh) + a chave geral no painel.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
. "$AQUI/_alvo.sh"

case "${1:-}" in
  "") MODO=importar ;; --listar) MODO=listar ;; --ativar) MODO=ativar ;; --desativar) MODO=desativar ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac

if [[ "$MODO" == importar ]]; then
  # os exports precisam bater com o gerador (alguém editou o .py e esqueceu de gerar?)
  if command -v docker >/dev/null || command -v node >/dev/null; then
    python3 "$RAIZ/n8n/build/gera_exports.py" >/dev/null
    git -C "$RAIZ" diff --quiet -- n8n/exports || { echo "n8n/exports mudou ao gerar de novo: confira e commite antes de importar." >&2; exit 1; }
  fi
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/pkg/build" "$TMP/pkg/exports"
cp "$RAIZ"/n8n/exports/*.json "$TMP/pkg/exports/"
cp "$RAIZ"/n8n/build/{n8nlib.py,prepara_importacao.py,api_n8n.py} "$TMP/pkg/build/"
cp "$AQUI/ia-n8n-remoto.sh" "$TMP/pkg/remoto.sh"
tar -C "$TMP/pkg" -czf "$TMP/pkg.tgz" .
envia_arquivo "$TMP/pkg.tgz" /tmp/mineirao-ia-n8n.tgz
no_servidor "set -e; D=\$(mktemp -d /tmp/mn-ia-XXXXXX); tar -C \$D -xzf /tmp/mineirao-ia-n8n.tgz; rm -f /tmp/mineirao-ia-n8n.tgz; bash \$D/remoto.sh $MODO"
