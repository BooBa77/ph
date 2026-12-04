#!/bin/sh
# Недельный снимок https://nature.baikal.ru/ (05.12.2026).
#
# Заказчик: «скрипт неизбежно нужен и раз в неделю смотреть сайт». Снимает
# сам бэкенд — отдельного контейнера нет; на хосте это запускает cron
# (строка — deploy/README.md §4.8). Снимок ложится в том ph_nature, оттуда
# его читает книга обмена; базу скрипт не трогает.
#
# В dev тот же прогон — вручную, планировщика там нет:
#   cd backend
#   node scripts/nature-site.mjs --refresh
#   DATABASE_URL=… node scripts/nature-orphans.mjs --refresh
set -eu

COMPOSE_DIR=${PH_COMPOSE_DIR:-/home/dl_admin_tsy/ph}

cd "$COMPOSE_DIR"

# `-T` — без TTY: под cron его нет, и docker compose иначе ругается.
docker compose -f docker-compose.prod.yml exec -T backend \
  sh -c 'node scripts/nature-site.mjs --refresh && node scripts/nature-orphans.mjs --refresh'
