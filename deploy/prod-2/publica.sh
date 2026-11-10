#!/usr/bin/env bash
# deploy/prod-2/publica.sh — põe no ar, no prod-2, o commit atual deste repositório.
# Roda no advotrack-prod (constrói aqui e manda a imagem por SSH) ou no próprio prod-2 (constrói lá).
#
#   deploy/prod-2/publica.sh            constrói, envia, troca a versão e espera ficar saudável
#   deploy/prod-2/publica.sh --voltar   volta para a versão anterior (mineirao-web:anterior)
#
# Só publica árvore limpa (tudo commitado): o que está no ar é sempre um commit que existe no git,
# anotado em /opt/mineirao/VERSAO. Primeira vez: deploy/prod-2/instala.sh antes.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
. "$AQUI/_alvo.sh"

espera_saude() {
  local estado=ausente
  for _ in $(seq 1 45); do
    estado="$(no_servidor "docker inspect -f '{{.State.Health.Status}}' mineirao-web 2>/dev/null" || echo ausente)"
    if [[ "$estado" == healthy ]]; then
      echo "No ar: $(no_servidor 'cat /opt/mineirao/VERSAO')"
      no_servidor 'docker exec mineirao-web wget -qO- http://127.0.0.1:8788/api/saude'; echo
      return 0
    fi
    sleep 2
  done
  echo "O mineirao-web não ficou saudável (estado: $estado). Últimas linhas do log:" >&2
  no_servidor 'docker logs --tail 30 mineirao-web' >&2 || true
  echo "Para voltar à versão anterior: deploy/prod-2/publica.sh --voltar" >&2
  return 1
}

no_servidor 'test -f /opt/mineirao/.env' || { echo "Falta /opt/mineirao/.env no prod-2: rode deploy/prod-2/instala.sh antes." >&2; exit 1; }

if [[ "${1:-}" == "--voltar" ]]; then
  no_servidor 'docker image inspect mineirao-web:anterior >/dev/null 2>&1' || { echo "Não há versão anterior para voltar." >&2; exit 1; }
  no_servidor 'cd /opt/mineirao && docker tag mineirao-web:anterior mineirao-web:atual && { [ -f VERSAO.anterior ] && echo "$(cat VERSAO.anterior) (voltou em $(date -Is))" > VERSAO || true; } && docker compose up -d'
  espera_saude
  exit
fi

cd "$RAIZ"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Há mudanças sem commit. Faça o commit antes de publicar (o que vai ao ar precisa existir no git):" >&2
  git status --short >&2
  exit 1
fi
COMMIT="$(git rev-parse --short=12 HEAD)"
RAMO="$(git rev-parse --abbrev-ref HEAD)"
[[ "$RAMO" == main ]] || echo "Aviso: publicando a branch '$RAMO', não a main."

echo "Construindo mineirao-web:$COMMIT..."
docker build -q -t "mineirao-web:$COMMIT" "$RAIZ" >/dev/null
if [[ $NO_PROD2 == 0 ]]; then
  echo "Enviando a imagem para o prod-2..."
  docker save "mineirao-web:$COMMIT" | gzip -1 | ssh prod-2 'gunzip | docker load -q' >/dev/null
  docker rmi "mineirao-web:$COMMIT" >/dev/null   # aqui não precisa guardar: quem guarda é o prod-2
fi

envia_arquivo "$AQUI/compose.yml" /opt/mineirao/compose.yml
no_servidor "cd /opt/mineirao && docker compose config -q \
  && if docker image inspect mineirao-web:atual >/dev/null 2>&1; then docker tag mineirao-web:atual mineirao-web:anterior; cp -f VERSAO VERSAO.anterior 2>/dev/null || true; fi \
  && docker tag mineirao-web:$COMMIT mineirao-web:atual && docker rmi mineirao-web:$COMMIT >/dev/null \
  && echo '$COMMIT ($RAMO) publicado em $(date -Is)' > VERSAO \
  && docker compose up -d \
  && docker image prune -f --filter label=projeto=mineirao >/dev/null"
espera_saude
