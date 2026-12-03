#!/usr/bin/env bash
# ============================================================
# Бэкап прод-состояния PeakHunter: база и загруженные файлы.
#
# Зачем вместе. Состояние прода — это два тома: ph_postgres_data
# (база) и ph_uploads (аватарки). До 03.12.2026 бэкапилась только
# база, поэтому после потери сервера остались бы пользователи без
# картинок. Теперь один запуск снимает и дамп, и архив тома — в один
# каталог, с одной меткой времени, чтобы пара «база + файлы» всегда
# была согласована.
#
# Куда кладёт. Рядом с прежними дампами, в ~/backups/ph/:
#   ph_2026-12-03_03-00.dump          — база, custom-формат pg_dump
#   ph_uploads_2026-12-03_03-00.tar.gz — том ph_uploads целиком
# Имена и расположение совпадают с прежними дампами: их забирает
# scripts/pull-backups.ps1 на рабочую машину.
#
# Запуск по cron (пользователь dl_admin_tsy):
#   0 3 * * * /home/dl_admin_tsy/ph/deploy/backup-ph.sh \
#     >> /home/dl_admin_tsy/backups/ph/backup.log 2>&1
#
# Проверка на dev (Docker не нужен, из Git Bash):
#   BACKUP_DIR=/tmp/ph-backup-test SKIP_DB=1 \
#     UPLOADS_SOURCE_DIR=/c/.../ph/backend/uploads \
#     bash deploy/backup-ph.sh
# В этом режиме вместо тома читается каталог, а дамп базы не снимается.
#
# Переменные окружения (все необязательные):
#   BACKUP_DIR         каталог бэкапов      (по умолчанию ~/backups/ph)
#   KEEP_DAYS          срок хранения, дней  (14 — как было у дампа базы)
#   DB_CONTAINER       контейнер с postgres (ph-prod-postgres-1)
#   DB_NAME, DB_USER   база и роль          (ph, ph_owner)
#   UPLOADS_VOLUME     том с файлами        (ph-prod_ph_uploads)
#   UPLOADS_IMAGE      образ с tar          (postgis/postgis:16-3.5-alpine)
#   UPLOADS_SOURCE_DIR каталог вместо тома  (только для проверки на dev)
#   SKIP_DB=1          не снимать дамп базы (только для проверки на dev)
# ============================================================

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/home/dl_admin_tsy/backups/ph}"
KEEP_DAYS="${KEEP_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-ph-prod-postgres-1}"
DB_NAME="${DB_NAME:-ph}"
DB_USER="${DB_USER:-ph_owner}"
UPLOADS_VOLUME="${UPLOADS_VOLUME:-ph-prod_ph_uploads}"
UPLOADS_IMAGE="${UPLOADS_IMAGE:-postgis/postgis:16-3.5-alpine}"
UPLOADS_SOURCE_DIR="${UPLOADS_SOURCE_DIR:-}"
SKIP_DB="${SKIP_DB:-0}"

DATE="$(date +%F_%H-%M)"
DUMP_FILE="${BACKUP_DIR}/${DB_NAME}_${DATE}.dump"
UPLOADS_FILE="${BACKUP_DIR}/${DB_NAME}_uploads_${DATE}.tar.gz"

log()  { echo "[$(date '+%F %T')] $*"; }
fail() { log "ERROR: $*"; exit 1; }

mkdir -p "$BACKUP_DIR"

# --- 1. База -------------------------------------------------
if [ "$SKIP_DB" = "1" ]; then
    log "SKIP_DB=1: дамп базы не снимается (режим проверки на dev)"
else
    log "дамп базы ${DB_NAME} из контейнера ${DB_CONTAINER}"
    db_part="${DUMP_FILE}.part"
    rm -f "$db_part"

    if ! docker exec "$DB_CONTAINER" \
            pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$db_part"; then
        rm -f "$db_part"
        fail "pg_dump завершился с ошибкой"
    fi
    [ -s "$db_part" ] || { rm -f "$db_part"; fail "дамп пустой"; }

    # Custom-формат pg_dump начинается с сигнатуры PGDMP. Без неё
    # «непустой файл» ничего не значит: это может быть текст ошибки.
    if [ "$(head -c 5 "$db_part")" != "PGDMP" ]; then
        rm -f "$db_part"
        fail "в дампе нет сигнатуры PGDMP"
    fi

    # Оглавление читается тем же контейнером: pg_restore одной версии
    # с pg_dump. Ловит обрыв записи, при котором файл уже не пустой.
    if ! docker exec -i "$DB_CONTAINER" pg_restore -l < "$db_part" > /dev/null; then
        rm -f "$db_part"
        fail "pg_restore не читает оглавление дампа"
    fi

    # Переименовываем только готовый файл: .part не выглядит как бэкап.
    mv -f "$db_part" "$DUMP_FILE"
    log "OK: ${DUMP_FILE} ($(du -h "$DUMP_FILE" | cut -f1))"
fi

# --- 2. Том с загруженными файлами ---------------------------
log "архив тома ${UPLOADS_VOLUME}"
up_part="${UPLOADS_FILE}.part"
rm -f "$up_part"

if [ -n "$UPLOADS_SOURCE_DIR" ]; then
    [ -d "$UPLOADS_SOURCE_DIR" ] || fail "нет каталога ${UPLOADS_SOURCE_DIR}"
    if ! tar -C "$UPLOADS_SOURCE_DIR" -czf "$up_part" .; then
        rm -f "$up_part"
        fail "tar не собрал каталог ${UPLOADS_SOURCE_DIR}"
    fi
else
    # docker run -v создаёт отсутствующий именованный том молча, и бэкап
    # получился бы пустым. Поэтому сначала проверяем, что том есть.
    if ! docker volume inspect "$UPLOADS_VOLUME" > /dev/null 2>&1; then
        fail "том ${UPLOADS_VOLUME} не найден"
    fi
    # tar запускается в уже имеющемся образе: отдельный alpine пришлось бы
    # тянуть из сети в три часа ночи. --entrypoint обходит entrypoint
    # postgres, чтобы он не пытался инициализировать базу.
    if ! docker run --rm --entrypoint tar \
            -v "${UPLOADS_VOLUME}:/data:ro" \
            "$UPLOADS_IMAGE" -C /data -czf - . > "$up_part"; then
        rm -f "$up_part"
        fail "docker run + tar не собрали том ${UPLOADS_VOLUME}"
    fi
fi

[ -s "$up_part" ] || { rm -f "$up_part"; fail "архив тома пустой"; }

# tar -tzf реально читает gzip и оглавление, а не только размер.
if ! tar -tzf "$up_part" > /dev/null; then
    rm -f "$up_part"
    fail "архив тома не читается"
fi

mv -f "$up_part" "$UPLOADS_FILE"
entries="$(tar -tzf "$UPLOADS_FILE" | wc -l)"
log "OK: ${UPLOADS_FILE} ($(du -h "$UPLOADS_FILE" | cut -f1), записей: ${entries})"

# --- 3. Ротация ----------------------------------------------
# Дампы базы и архивы тома стареют вместе: одна метка времени, один срок.
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${DB_NAME}_*.dump" \
    -mtime "+${KEEP_DAYS}" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${DB_NAME}_uploads_*.tar.gz" \
    -mtime "+${KEEP_DAYS}" -delete
log "удалены файлы старше ${KEEP_DAYS} дней"
log "готово"
