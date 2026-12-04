# Прод-инфраструктура PeakHunter

Здесь лежит то, что должно совпадать с боевым сервером: прод-compose,
хостовый nginx и скрипт бэкапа. До 03.12.2026 эти файлы копировались на
сервер руками, поэтому копии могли разъехаться. Цель — один чекаут
репозитория на сервере, из которого берутся и конфиги, и скрипты.

**Состояние:** шаг подготовки выполнен 03.12.2026. На сервере в этом шаге
ничего не менялось — только чтение. Установка (чекаут, cron, nginx) идёт
отдельной командой владельца; порядок ниже.

---

## 1. Что проверено на сервере 03.12.2026

Всё снято чтением: `ls`, `cat`, `sha256sum`, `docker ps`, `docker compose
config`, `crontab -l`. Ничего не перезапускалось и не копировалось.

| Что | Состояние |
|---|---|
| `/home/dl_admin_tsy/ph-prod/docker-compose.yml` | 3673 байта, sha256 `4401356e…f02d` — **совпадает** с `docker-compose.prod.yml` в репозитории на момент проверки |
| `docker-compose.yml.bak-20261006-064424` | Тот же sha256, то есть это копия действующего файла, а не другой версии |
| `/etc/nginx/sites-available/ph.booba.fvds.ru` | sha256 `af0dbf74…0fb8`; отличается от `nginx.host.conf` **только блоком SSE** и комментариями (см. §7) |
| Git-чекаут | **нет**: `.git` под `/home/dl_admin_tsy` не найден, хотя git 2.43.0 установлен |
| Compose-проект | имя `ph-prod` — взято из имени каталога `/home/dl_admin_tsy/ph-prod` |
| Тома | `ph-prod_ph_postgres_data` — 75.63 МБ; `ph-prod_ph_uploads` — 7.598 кБ |
| Содержимое `ph_uploads` | один файл: `avatars/34acb54b-…/57ea00ec-….webp`, 7598 байт |
| Дампы | `~/backups/ph/ph_ГГГГ-ММ-ДД_03-00.dump`, ежедневно в 03:00, ротация 14 дней |
| Бэкап файлов | **нет**: `backup-ph.sh` делает только `pg_dump` |
| Cron | три задачи: `backup-ph.sh`, `backup-u40ta.sh`, недельный `docker image prune -f` |
| Диск | 15 ГБ, занято 6.8 ГБ, свободно 7.2 ГБ |
| Docker / Compose | 29.6.1 / v5.2.0 |

Имена томов и контейнеров начинаются с `ph-prod_` / `ph-prod-` именно
из-за имени каталога. Это главная ловушка перехода — см. §4.

---

## 2. Целевая схема

```
/home/dl_admin_tsy/ph/                 # git-чекаут репозитория (ветка main)
  .env                                 # 600, в git не входит
  docker-compose.prod.yml              # name: ph-prod закреплено в файле
  nginx.host.conf                      # источник хостового конфига
  deploy/backup-ph.sh                  # база + том ph_uploads
  deploy/README.md                     # этот файл

/home/dl_admin_tsy/backups/ph/         # рядом с прежними дампами:
  ph_2026-12-03_03-00.dump
  ph_uploads_2026-12-03_03-00.tar.gz

/etc/nginx/sites-available/ph.booba.fvds.ru   # копия nginx.host.conf
```

Почему чекаут в `/home/dl_admin_tsy/ph`, а не в старом `ph-prod`:
старый каталог остаётся нетронутым для отката. Имя compose-проекта от
каталога больше не зависит — оно закреплено строкой `name: ph-prod`.

---

## 3. Бэкап: что теперь снимается

Скрипт `deploy/backup-ph.sh` за один запуск делает два файла с одной
меткой времени:

| Файл | Что | Проверка в скрипте |
|---|---|---|
| `ph_ГГГГ-ММ-ДД_ЧЧ-ММ.dump` | база `ph`, `pg_dump -Fc` | не пустой, сигнатура `PGDMP`, оглавление читается `pg_restore -l` |
| `ph_uploads_ГГГГ-ММ-ДД_ЧЧ-ММ.tar.gz` | том `ph_uploads` целиком | не пустой, `tar -tzf` читает оглавление |

Оба файла пишутся во временный `.part` и переименовываются только после
проверки: недоделанный бэкап не должен выглядеть как готовый. Ротация
общая — 14 дней, как была у дампа базы.

Том проверяется через `docker volume inspect` **до** `docker run`: если
тома нет, Docker создал бы пустой том и «успешный» пустой архив. Архив
собирается в уже имеющемся образе `postgis/postgis:16-3.5-alpine`
(`--entrypoint tar`), без скачивания нового образа в три часа ночи.

Запуск вручную (после установки):

```sh
/home/dl_admin_tsy/ph/deploy/backup-ph.sh
tail -5 /home/dl_admin_tsy/backups/ph/backup.log
```

Проверка на dev без Docker (Docker в рабочей ВМ недоступен):

```sh
BACKUP_DIR=/tmp/ph-backup-test SKIP_DB=1 \
  UPLOADS_SOURCE_DIR=/c/.../ph/backend/uploads \
  bash deploy/backup-ph.sh
tar -tzf /tmp/ph-backup-test/ph_uploads_*.tar.gz | head
```

В этом режиме вместо тома читается каталог, дамп базы не снимается;
остальные шаги — те же самые.

### Восстановление

Дамп базы (сначала прочитать оглавление, потом решать):

```sh
docker exec -i ph-prod-postgres-1 pg_restore -l < ph_2026-12-03_03-00.dump | head
# ВНИМАНИЕ: очищает базу перед заливкой
docker exec -i ph-prod-postgres-1 pg_restore -U ph_owner -d ph \
  --clean --if-exists < ph_2026-12-03_03-00.dump
```

Файлы (том можно восстанавливать на работающем бэкенде, но лучше
остановить его на время распаковки):

```sh
docker run --rm -i --entrypoint tar -v ph-prod_ph_uploads:/data \
  postgis/postgis:16-3.5-alpine -C /data -xzf - < ph_uploads_2026-12-03_03-00.tar.gz
docker exec ph-prod-backend-1 ls -la /app/uploads/avatars
```

`tar` запускается от root и сохраняет владельца `node:node` из архива —
именно этого ждёт бэкенд.

---

## 4. Переход на чекаут (после разрешения владельца)

Ниже — порядок для сервера. Каждый шаг можно проверить до следующего.
`sudo` нужен только для nginx.

### 4.1. Preflight

```sh
cd /home/dl_admin_tsy
ls -la ph-prod                       # .env на месте, права 600
docker volume ls | grep ph-prod      # оба тома существуют
crontab -l                           # три задачи, пути старые
```

### 4.2. Клонировать репозиторий

```sh
cd /home/dl_admin_tsy
git clone https://github.com/BooBa77/ph.git ph
cd ph
git log --oneline -1                 # тот коммит, который выкатываем
```

Репозиторий публичный, ключей на сервере не нужно. Если `ph` уже есть,
вместо clone — `git -C /home/dl_admin_tsy/ph pull --ff-only`.

### 4.3. Перенести `.env`

```sh
install -m 600 /home/dl_admin_tsy/ph-prod/.env /home/dl_admin_tsy/ph/.env
ls -l /home/dl_admin_tsy/ph/.env     # -rw-------
git -C /home/dl_admin_tsy/ph status --short   # .env быть не должно
```

`.env` в `.gitignore`, но проверить глазами обязательно: репозиторий
публичный, пароль прод-БД из него уже однажды утёк.

### 4.4. Проверить compose, ничего не создавая

```sh
cd /home/dl_admin_tsy/ph
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml ps
```

`config --quiet` ничего не печатает и не содержит секретов — не
запускайте `config` без `--quiet` в чат и логи. `ps` должен показать
**существующие** контейнеры `ph-prod-frontend-1`, `ph-prod-backend-1`,
`ph-prod-postgres-1`. Если вместо этого «no containers» или появились
`ph-*` (без `prod`), значит `name: ph-prod` не применился — остановиться.

Дополнительно:

```sh
docker volume ls | grep ph-prod      # те же два тома, новых нет
```

### 4.5. Переключить cron на скрипт из чекаута

```sh
crontab -l > /home/dl_admin_tsy/crontab.$(date +%F_%H-%M).bak
crontab -l | sed 's#/home/dl_admin_tsy/scripts/backup-ph.sh#/home/dl_admin_tsy/ph/deploy/backup-ph.sh#' | crontab -
crontab -l
```

Первая строка должна указывать на `ph/deploy/backup-ph.sh`, лог остаётся
прежним. Старый `scripts/backup-ph.sh` пока не удалять — это откат.

Первый запуск вручную (после переключения):

```sh
/home/dl_admin_tsy/ph/deploy/backup-ph.sh
ls -lh /home/dl_admin_tsy/backups/ph | tail -4
```

Должны появиться **два** файла с одной меткой времени. Если появился
только дамп — скрипт упал на архиве, смотреть `backup.log`.

### 4.6. Поставить хостовый nginx из чекаута

```sh
sudo install -d -m 755 /home/dl_admin_tsy/backups/nginx
sudo cp -a /etc/nginx/sites-available/ph.booba.fvds.ru \
  /home/dl_admin_tsy/backups/nginx/ph.booba.fvds.ru.$(date +%F_%H-%M).bak
sudo install -m 0644 /home/dl_admin_tsy/ph/nginx.host.conf \
  /etc/nginx/sites-available/ph.booba.fvds.ru
sudo nginx -t && sudo systemctl reload nginx
```

Откат, если `nginx -t` не прошёл:

```sh
sudo cp -a /home/dl_admin_tsy/backups/nginx/ph.booba.fvds.ru.<метка>.bak \
  /etc/nginx/sites-available/ph.booba.fvds.ru
sudo nginx -t && sudo systemctl reload nginx
```

**Почему копия, а не симлинк.** Certbot при продлении сертификата правит
установленный файл. Симлинк в чекаут означал бы, что certbot меняет файл
репозитория. Поэтому источник истины — git, а установка — явная команда
`install`; перед следующим обновлением сравните установленный файл с
репозиторием и перенесите правки certbot.

### 4.7. Проверить прод

```sh
docker compose -f /home/dl_admin_tsy/ph/docker-compose.prod.yml ps
curl -s http://127.0.0.1:3001/api/health
ls -lh /home/dl_admin_tsy/backups/ph | tail -4
crontab -l
```

Ничего не перезапускается: контейнеры, образы и тома те же, меняются
только источники конфигов и путь cron. `up -d` в этом шаге не нужен.

### 4.8. Недельный снимок nature.baikal.ru

Книга обмена строится по снимку сайта; без cron он остаётся на дате
последнего ручного прогона. Раз в неделю его обновляет
`deploy/nature-weekly.sh`: он выполняет `nature-site.mjs --refresh`
и `nature-orphans.mjs --refresh` внутри бэкенда, файлы ложатся в том
`ph_nature`, который читает `OBJECTS_SITE_SNAPSHOT`.

```sh
crontab -l > /home/dl_admin_tsy/crontab.$(date +%F_%H-%M).bak
(crontab -l; echo '17 4 * * 1 sh /home/dl_admin_tsy/ph/deploy/nature-weekly.sh >> /home/dl_admin_tsy/backups/ph/nature.log 2>&1') | crontab -
crontab -l
```

Понедельник 04:17 — через час после бэкапов и в стороне от них; пауза
2,5 с на 28 запросов, весь прогон около двух минут.

Первый запуск — сразу, не дожидаясь понедельника:

```sh
sh /home/dl_admin_tsy/ph/deploy/nature-weekly.sh
docker compose -f /home/dl_admin_tsy/ph/docker-compose.prod.yml exec -T backend \
  ls -lh scripts/data/nature/site-objects.json scripts/data/nature/site-objects-orphans.json
```

Проверка в админке: «nature.baikal.ru» → «Скачать книгу» → лист «Справка»,
дата снимка — сегодняшняя. Если снимка нет, книга собирается только
из базы и говорит об этом.

**Почему cron, а не сам бэкенд.** Планировщик в приложении — ещё одна
поломка без выгоды: скрипт ничего не знает о HTTP и базе (кроме чтения
справочника в orphan-проходе), ему достаточно cron и запущенного
контейнера. Тома хватает, чтобы снимок пережил деплой.

---

## 5. Откат

Всё возвращается без простоя, потому что старый каталог и старый скрипт
не удаляются:

1. `crontab -l | sed 's#…/ph/deploy/backup-ph.sh#…/scripts/backup-ph.sh#' | crontab -`
2. `sudo cp -a /home/dl_admin_tsy/backups/nginx/<бэкап> /etc/nginx/sites-available/ph.booba.fvds.ru && sudo nginx -t && sudo systemctl reload nginx`
3. Compose: `cd /home/dl_admin_tsy/ph-prod && docker compose …` — проект
   тот же `ph-prod`, тома и контейнеры те же.

Чекаут `/home/dl_admin_tsy/ph` можно оставить: он ничего не запускает.

---

## 6. Расхождения конфигов на 03.12.2026

| Файл | Сервер | Репозиторий | Что делать |
|---|---|---|---|
| `docker-compose.yml` / `docker-compose.prod.yml` | sha256 `4401356e…` | до этого шага — тот же; после — добавлено `name: ph-prod` и шапка про чекаут | Ставится чекаутом; при установке `config --quiet` и `ps` обязательны |
| `nginx.host.conf` | без блока SSE, с BOM | с блоком SSE (добавлен 06.11.2026) и комментариями | Поставить из чекаута в §4.6; блок SSE безвреден для старого бэкенда (просто некому отвечать), но проверить `nginx -t` |
| `backup-ph.sh` | `/home/dl_admin_tsy/scripts/`, только база | `deploy/backup-ph.sh`, база + том | Переключить cron в §4.5, старый файл оставить для отката |
| Git-чекаут | нет | — | §4.2 |

Прочие отличия серверного nginx — только BOM в начале файла и
отсутствие комментариев; функционально это тот же конфиг без SSE.

---

## 7. Грабли

1. **Имя compose-проекта.** Пока `name: ph-prod` не было, проект назывался
   по каталогу. Чекаут в `~/ph` без `name` создал бы новые пустые тома
   `ph_ph_postgres_data` и `ph_ph_uploads`, а прод остался бы с пустой
   базой. Поэтому `name: ph-prod` закреплено в файле и меняться не должно.
2. **`.env` не в git.** После clone его нужно скопировать отдельно и
   проверить права `600`. Значения — в `docs/host/ACCESS.md` (не в
   репозитории).
3. **Certbot и симлинк.** Установленный конфиг nginx — копия, а не ссылка
   в чекаут: иначе certbot изменит файл репозитория.
4. **`docker compose config` печатает секреты.** В логах и переписке
   использовать `--quiet`.
5. **`docker run -v` создаёт том.** Скрипт бэкапа поэтому сначала делает
   `docker volume inspect`; не убирайте эту проверку.
6. **Один бэкап — два файла.** Если в каталоге появился только `.dump`,
   архив тома не снялся; смотреть `backup.log`, а не считать бэкап полным.
7. **Первый запуск бэкапа — вручную.** Не ждать 03:00, чтобы убедиться,
   что cron видит новый путь и оба файла появляются.
