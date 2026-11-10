#!/bin/sh
# Backup diário do banco do Mineirão com rotação (guarda 14 dias).
# Cron (todo dia às 4h):  0 4 * * * /caminho/do/repo/deploy/backup.sh >> /var/log/mineirao-backup.log 2>&1
# Precisa do pg_dump (pacote postgresql-client) e do DATABASE_URL no .env do repositório.
set -eu

DIR_REPO="$(cd "$(dirname "$0")/.." && pwd)"
DESTINO="${BACKUP_DIR:-/var/backups/mineirao}"
DIAS="${BACKUP_DIAS:-14}"

DATABASE_URL="$(grep -E '^DATABASE_URL=' "$DIR_REPO/.env" | cut -d= -f2-)"
[ -n "$DATABASE_URL" ] || { echo "DATABASE_URL vazio no .env"; exit 1; }

mkdir -p "$DESTINO"
ARQ="$DESTINO/mineirao-$(date +%Y-%m-%d_%H%M).sql.gz"
pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip -9 > "$ARQ"
find "$DESTINO" -name 'mineirao-*.sql.gz' -mtime +"$DIAS" -delete
echo "$(date -Iseconds) backup ok: $ARQ ($(du -h "$ARQ" | cut -f1))"
