import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';

import { isAdminUser } from '../calendar/admin';
import {
  GeoObjectDto,
  GeoObjectListDto,
  GeoObjectQueryDto,
} from './dto/geo-object.dto';
import {
  ObjectRelationPersonDto,
  ObjectRelationsDto,
  ObjectRelationTripDto,
} from './dto/object-relations.dto';
import {
  ObjectSiteNewsItemDto,
  ObjectSiteNewsListDto,
} from './dto/object-site-news.dto';
import { ObjectVisitDto } from './dto/object-visit.dto';
import { GeoObject } from './entities/geo-object.entity';
import { ObjectSiteNews } from './entities/object-site-news.entity';

/** Сколько объектов отдавать, если клиент не попросил иначе. */
const DEFAULT_LIMIT = 50;

/**
 * Потолок списков вокруг объекта.
 *
 * Под объектом показываются две истории: походы и люди. Их число растёт
 * годами, а платить за это должен не браузер: одна популярная вершина
 * может накопить сотни походов. 200 строк — уже больше, чем человек
 * пролистает, но всё ещё дешёвый ответ; `total` при этом честно говорит,
 * сколько нашлось всего, и интерфейс не выдаёт обрезанный список за полный.
 */
const RELATIONS_LIMIT = 200;

/**
 * Сколько символов маршрута отдавать в строке списка.
 *
 * В базе маршрут — markdown до 20 000 символов. В плашке под объектом он
 * занимает одну строку между участниками и датами, поэтому сервер отдаёт
 * готовый короткий текст: тянуть в ответ килобайты ради обрезанной строки
 * незачем. 240 символов — примерно две строки на десктопе; на 390 всё
 * равно обрезается по ширине, полный текст — в `title`.
 */
const ROUTE_PREVIEW_LIMIT = 240;

/**
 * Типы, у которых карта — точка и у которых разрешена ручная отметка
 * (заказчик 03.12.2026, 04.12.2026).
 *
 * «Скала» заказчика — это наш «скальник»; старое написание оставлено,
 * чтобы старые данные не потеряли карту. Остальные типы (озеро, река,
 * хребет…) на карте не рисуются и отметить себя вручную нельзя: у озера
 * нет одной точки, а у района — тем более.
 */
const POINT_OBJECT_TYPES = [
  'вершина',
  'перевал',
  'водопад',
  'скальник',
  'скала',
  'пещера',
];

/**
 * Справочник географических объектов — только чтение.
 *
 * Создаёт и правит объекты админ скриптом или своим инструментом, через
 * API пользователь их не заводит. Отсюда единственный метод: найти.
 *
 * Отдельный сервис, а не метод в `TripsService`: тот уже отвечает за походы
 * целиком, и справочник в нём был бы ещё одной причиной его роста. Домен
 * один (поход не существует без цели), поэтому и модуль общий.
 */
@Injectable()
export class ObjectsService {
  constructor(
    @InjectRepository(GeoObject)
    private readonly objectsRepository: Repository<GeoObject>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Найти объекты по подстроке имени.
   *
   * Родитель подтягивается сразу: без него список выбора состоит из одних
   * имён, а имена в справочнике повторяются.
   *
   * `%` и `_` в поисковой строке экранируются — иначе «%» пользователя
   * превратился бы в «найди всё», а это не поиск, а его отсутствие.
   */
  async list(query: GeoObjectQueryDto): Promise<GeoObjectListDto> {
    // Список id важнее поиска: он приходит, когда объекты уже известны,
    // и подстрока имени тут ни при чём.
    const ids = (query.ids ?? '')
      .split(',')
      .map((id) => Number(id.trim()))
      .filter((id) => Number.isSafeInteger(id) && id > 0);

    // Если `ids` передан — отвечаем **только** по нему, даже если после
    // разбора не осталось ни одного id. Иначе запрос с мусором вместо id
    // вернул бы весь справочник: не ошибка, но сюрприз, на который
    // вызывающий не рассчитывал.
    if (query.ids !== undefined) {
      if (ids.length === 0) return { objects: [] };

      const found = await this.objectsRepository
        .createQueryBuilder('object')
        .leftJoinAndSelect('object.parent', 'parent')
        .where('object.id IN (:...ids)', { ids })
        .orderBy('object.name', 'ASC')
        .getMany();

      return { objects: found.map((object) => GeoObjectDto.from(object)) };
    }

    const qb = this.objectsRepository
      .createQueryBuilder('object')
      .leftJoinAndSelect('object.parent', 'parent')
      // Имя свойства, а не колонки: при `take` TypeORM пересобирает
      // ORDER BY и разыскивает колонку через findColumnWithPropertyPath.
      .orderBy('object.name', 'ASC')
      .take(query.limit ?? DEFAULT_LIMIT);

    const search = query.search?.trim();
    if (search) {
      const escaped = search.replace(/[%_\\]/g, '\\$&');
      qb.andWhere('object.name ILIKE :search', { search: `%${escaped}%` });
    }

    const found = await qb.getMany();

    return { objects: found.map((object) => GeoObjectDto.from(object)) };
  }

  /**
   * Дочерние объекты: «район → хребет → вершина» (03.12.2026).
   *
   * Отдельный запрос, а не поле в `GeoObjectDto`: у района бывают сотни
   * детей (в справочнике — до 877), и прикладывать их к каждому ответу
   * поиска значило бы гонять мегабайты ради выпадающего списка.
   *
   * Сортировка — сначала по типу, потом по имени. По типу, потому что
   * карточка группирует детей по типу, и порядок групп должен быть
   * предсказуемым, а не зависеть от порядка строк в базе.
   */
  async children(id: string): Promise<GeoObjectListDto> {
    const exists = await this.objectsRepository.existsBy({ id });
    if (!exists) throw new NotFoundException('Объект не найден');

    const found = await this.objectsRepository.find({
      where: { parentId: id },
      relations: { parent: true },
      order: { type: 'ASC', name: 'ASC' },
    });

    return { objects: found.map((object) => GeoObjectDto.from(object)) };
  }

  /**
   * Походы и люди вокруг объекта (03.12.2026).
   *
   * Заказчик: под карточкой — «Походы», в чьи маршруты попадал объект,
   * и «Бывалые туристы», которые там были. Объект считается частью маршрута,
   * если он цель похода (`trips.goal_object_id`) **или** упомянут в тексте
   * (`trip_route_elements`, производная от `route_text`).
   *
   * **Один ответ на два списка.** Это один экран и одно состояние загрузки:
   * два запроса с клиента дали бы два независимых «мигания» подряд. Здесь
   * тоже два SQL-запроса, но они уходят параллельно и собираются в один
   * ответ; N+1 нет — участники похода приходят json-массивом в той же
   * строке, а имя человека — строкой второго списка.
   *
   * **Видимость — та же, что у ленты** (`TripsService.list`): публичный
   * поход, свой как организатор или тот, где смотрящий участник. Приватный
   * поход постороннему не показывается ни в походах, ни в людях: участники
   * закрытого похода — тоже факт закрытого похода.
   *
   * **Походы — только состоявшиеся** (замечание заказчика 03.12.2026):
   * завершённые и неотменённые. В строке больше нет подписи «Завершён»:
   * раз список состоит только из завершённых, она повторяла бы одно и то же.
   * Планы и отмены под объектом не показываются.
   *
   * **Люди — только «были»:** завершённый, неотменённый поход и участие
   * `going`. Идущий в планах или отменивший поход человек сюда не попадает:
   * «побывал» — это про состоявшееся. Организатор попадает на общих
   * основаниях: если он тоже шёл, он такой же участник.
   *
   * Люди без аккаунта (`users.is_virtual`) и удалённые в списке «Бывалые
   * туристы» пропускаются: строку нужно открыть в `/people/:id`, а у них
   * профиля нет. Это то же правило, что у «Одногруппников» в публичном
   * профиле. В строке похода участники показываются все идущие, включая
   * людей без аккаунта: там имя — факт состава, а не ссылка.
   *
   * Несуществующий объект — 404, а не два пустых списка: опечатка в id
   * выглядела бы как «здесь никто не был».
   */
  async relations(
    id: string,
    viewerUserId: string,
  ): Promise<ObjectRelationsDto> {
    const exists = await this.objectsRepository.existsBy({ id });
    if (!exists) throw new NotFoundException('Объект не найден');

    const [trips, people] = await Promise.all([
      this.relationTrips(id, viewerUserId),
      this.relationPeople(id, viewerUserId),
    ]);

    const total = this.totalOf(people.rows);

    return {
      trips: {
        items: trips.rows.map((row) => this.toRelationTrip(row)),
        total: this.totalOf(trips.rows),
      },
      people: {
        items: people.rows.map((row) => this.toRelationPerson(row)),
        total,
        usersTotal: people.usersTotal,
        sharePercent:
          people.usersTotal > 0
            ? Math.round((total / people.usersTotal) * 10_000) / 100
            : 0,
        viewerVisited: people.viewerVisited,
      },
    };
  }

  /**
   * Отметить «я здесь был» (04.12.2026).
   *
   * Заказчик: для точечных объектов под карточкой есть кнопка, а дату можно
   * не помнить, помнить год, год и месяц или полную дату. Отметка одна
   * на пару «человек + объект»: повторная перезаписывает дату, а не заводит
   * вторую строку.
   *
   * **Поход отменяет ручную отметку.** Если человек уже был здесь
   * завершённым походом, отметка ему не нужна: она удаляется, а запрос
   * отвечает 409 — интерфейс к этому моменту кнопку уже не показывает,
   * но прямой запрос должен вести себя так же. Удаление здесь же, а не
   * только при завершении похода: так строка не переживёт гонку «сходил →
   * отметился».
   *
   * `method` — POST, а не PUT: это действие «я был», и повтор его
   * идемпотентен по смыслу (обновляет ту же строку), поэтому разницы
   * с PUT для клиента нет; POST читается как команда.
   */
  async visit(id: string, userId: string, dto: ObjectVisitDto): Promise<void> {
    const object = await this.objectsRepository.findOne({
      where: { id },
      select: { id: true, type: true },
    });

    if (!object) throw new NotFoundException('Объект не найден');

    if (!POINT_OBJECT_TYPES.includes(object.type)) {
      throw new BadRequestException(
        'Отметка «я здесь был» доступна только для точечных объектов',
      );
    }

    this.assertVisitDate(dto);

    if (await this.hasTripToObject(id, userId)) {
      await this.dataSource.query(
        `DELETE FROM object_visits WHERE object_id = $1 AND user_id = $2`,
        [id, userId],
      );
      throw new ConflictException(
        'Вы уже были здесь по походу — отметка не нужна',
      );
    }

    await this.dataSource.query(
      `INSERT INTO object_visits (object_id, user_id, visit_year, visit_month, visit_day)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (object_id, user_id) DO UPDATE
         SET visit_year = EXCLUDED.visit_year,
             visit_month = EXCLUDED.visit_month,
             visit_day = EXCLUDED.visit_day,
             updated_at = now()`,
      [id, userId, dto.year ?? null, dto.month ?? null, dto.day ?? null],
    );
  }

  /**
   * Снять свою ручную отметку (крестик у имени в «Бывалых туристах»).
   *
   * Идемпотентно: удалять нечего — не ошибка. Отметку похода снять нельзя,
   * её здесь и нет: запрос трогает только `object_visits`.
   */
  async cancelVisit(id: string, userId: string): Promise<void> {
    const exists = await this.objectsRepository.existsBy({ id });
    if (!exists) throw new NotFoundException('Объект не найден');

    await this.dataSource.query(
      `DELETE FROM object_visits WHERE object_id = $1 AND user_id = $2`,
      [id, userId],
    );
  }

  /**
   * Сообщения админке о новых объектах сайта (04.12.2026).
   *
   * Пишет их cron-скрипт `nature-watch.mjs`: он сверяет снимок сайта
   * со справочником и складывает найденное в `object_site_news`. Здесь —
   * только чтение непросмотренных, свежие сверху. Доступ — админский:
   * `isAdminUser`, та же проверка, что у календаря и снаряжения.
   */
  async siteNews(userId: string): Promise<ObjectSiteNewsListDto> {
    this.assertAdmin(userId);

    const repository = this.dataSource.getRepository(ObjectSiteNews);

    // `total` — сколько ждёт просмотра всего, а не сколько влезло в ответ:
    // список ограничен 200 строками, и админка не должна выдавать усечённое
    // за полное (то же правило, что у списков вокруг объекта).
    const [rows, total] = await Promise.all([
      repository.find({
        where: { acknowledgedAt: IsNull() },
        order: { lastSeenAt: 'DESC' },
        take: 200,
      }),
      repository.count({ where: { acknowledgedAt: IsNull() } }),
    ]);

    return {
      items: rows.map((row) => this.toSiteNews(row)),
      total,
    };
  }

  /**
   * «Просмотрено» — закрыть все сообщения о новых объектах.
   *
   * Удалять строки незачем: история «что появлялось на сайте» полезна,
   * а `acknowledged_at` убирает их из списка. Если объект заведут
   * в справочник, cron отметит строку сам — кнопка нужна для тех, что
   * заводить не собираются.
   */
  async acknowledgeSiteNews(userId: string): Promise<{ closed: number }> {
    this.assertAdmin(userId);

    const result = await this.dataSource
      .getRepository(ObjectSiteNews)
      .update({ acknowledgedAt: IsNull() }, { acknowledgedAt: new Date() });

    return { closed: result.affected ?? 0 };
  }

  private assertAdmin(userId: string): void {
    if (!isAdminUser(userId)) {
      throw new ForbiddenException('Раздел только для администратора');
    }
  }

  private toSiteNews(row: ObjectSiteNews): ObjectSiteNewsItemDto {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      region: row.region,
      url: row.url,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
    };
  }

  /**
   * Был ли человек у объекта завершённым походом.
   *
   * Видимость здесь не проверяется: это свои данные смотрящего, а не чужие.
   * `$2` — объект, `$1` — человек: так же, как в запросах списков.
   */
  private async hasTripToObject(id: string, userId: string): Promise<boolean> {
    const rows = (await this.dataSource.query(
      `SELECT 1
         FROM trips t
         JOIN trip_participants person
           ON person.trip_id = t.id
          AND person.user_id = $1
          AND person.status = 'going'
        WHERE t.completed_at IS NOT NULL
          AND t.cancelled_at IS NULL
          AND ${this.objectInRoute()}
        LIMIT 1`,
      [userId, id],
    )) as unknown[];

    return rows.length > 0;
  }

  /**
   * Проверить ручную дату: части согласованы, дата существует, не в будущем.
   *
   * Всё это — про доверие к вводу: «31 февраля» не должно доехать до базы,
   * а посещение в будущем — это не воспоминание. Год без месяца и месяц
   * без дня разрешены намеренно (заказчик: «можно ввести только год,
   * только год+месяц или полную дату»).
   */
  private assertVisitDate(dto: ObjectVisitDto): void {
    const year = dto.year ?? null;
    const month = dto.month ?? null;
    const day = dto.day ?? null;

    if (month !== null && year === null) {
      throw new BadRequestException('Месяц указывается вместе с годом');
    }
    if (day !== null && month === null) {
      throw new BadRequestException('День указывается вместе с месяцем');
    }
    if (year === null) return;

    if (month !== null && day !== null) {
      const probe = new Date(Date.UTC(year, month - 1, day));
      if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
      ) {
        throw new BadRequestException('Такой даты нет');
      }
    }

    const now = new Date();
    const currentYear = now.getFullYear();

    if (year > currentYear) {
      throw new BadRequestException('Дата посещения не может быть в будущем');
    }

    if (year === currentYear) {
      const currentMonth = now.getMonth() + 1;
      if (month !== null && month > currentMonth) {
        throw new BadRequestException('Дата посещения не может быть в будущем');
      }
      if (month === currentMonth && day !== null && day > now.getDate()) {
        throw new BadRequestException('Дата посещения не может быть в будущем');
      }
    }
  }

  /**
   * Походы с объектом в маршруте — только состоявшиеся.
   *
   * Завершённый и неотменённый поход: в строке больше не нужна подпись
   * «Завершён», потому что других здесь нет. Планы и отмены объект тоже
   * видел, но список под карточкой отвечает на вопрос «кто уже сходил»,
   * а не «кто собирается» (замечание заказчика 03.12.2026).
   *
   * Порядок — по дате похода от новой к старой: `starts_at` (решение по
   * датам), затем `completed_at` (у завершённого без дат другой отметки
   * нет). Походы без дат — в конце по свежести создания.
   *
   * **Участники собираются здесь же**, json-массивом в строке похода:
   * отдельный запрос на каждый поход был бы N+1, а под объектом бывает
   * до двухсот походов. Организатор — первым, если он идёт; остальные
   * по имени. В строке это главное: цель под объектом почти всегда
   * совпадает с его именем.
   *
   * **Маршрут тоже здесь.** `route_text` хранит ссылки `[[object:N]]`,
   * а для строки списка нужны имена: в том же запросе собирается
   * `routeObjects` — объекты, упомянутые в маршруте. Разметку и токены
   * снимает `routePreview` в сервисе, поэтому наружу уходит готовая
   * одна строка, а не сырой markdown с id.
   */
  private async relationTrips(
    id: string,
    viewerUserId: string,
  ): Promise<{ rows: RelationTripRow[] }> {
    const rows = (await this.dataSource.query(
      `SELECT t.id,
              o.name AS "title",
              t.starts_at AS "startsAt",
              t.ends_at AS "endsAt",
              t.completed_at AS "completedAt",
              t.route_text AS "routeText",
              COALESCE((
                SELECT json_agg(
                         json_build_object(
                           'id', element.object_id::text,
                           'name', route_object.name
                         )
                       )
                  FROM trip_route_elements element
                  JOIN objects route_object ON route_object.id = element.object_id
                 WHERE element.trip_id = t.id
              ), '[]'::json) AS "routeObjects",
              COALESCE((
                SELECT json_agg(
                         json_build_object(
                           'id', person.user_id,
                           'displayName', participant.display_name
                         )
                         ORDER BY (person.user_id = t.organizer_user_id) DESC,
                                  participant.display_name ASC
                       )
                  FROM trip_participants person
                  JOIN users participant ON participant.id = person.user_id
                 WHERE person.trip_id = t.id
                   AND person.status = 'going'
              ), '[]'::json) AS "participants",
              count(*) OVER() AS "total"
         FROM trips t
         JOIN objects o ON o.id = t.goal_object_id
        WHERE t.completed_at IS NOT NULL
          AND t.cancelled_at IS NULL
          AND ${this.objectInRoute()}
          AND ${this.visibleToViewer()}
        ORDER BY COALESCE(t.starts_at, t.completed_at) DESC NULLS LAST,
                 t.created_at DESC,
                 t.id DESC
        LIMIT ${RELATIONS_LIMIT}`,
      [viewerUserId, id],
    )) as RelationTripRow[];

    return { rows };
  }

  /**
   * Люди, побывавшие у объекта: походы и ручные отметки (04.12.2026).
   *
   * `last_at` — дата последнего посещения, по ней же сортировка. Человек,
   * ходивший трижды, — одна строка, а не три. Дата похода берётся как
   * `max(COALESCE(starts_at, completed_at))`: завершённый поход без решённых
   * дат существует, и тогда единственная дата — отметка завершения.
   *
   * **Поход главнее ручной отметки.** Если человек уже был здесь походом,
   * его ручная строка не показывается (`NOT EXISTS` по `trip_hits`):
   * поход — факт, отметка — воспоминание, и две строки об одном человеке
   * в списке бывалых были бы враньём о двух посещениях. Сама строка
   * удаляется при завершении похода и при попытке отметиться заново.
   *
   * **Ручная отметка может быть без даты.** Тогда `make_date` даёт NULL,
   * и человек уходит в конец списка (`NULLS LAST`) — ровно так заказчик
   * и просил: «если дату не помнит, то при сортировке его в самый низ».
   * Год и месяц без числа считаются началом периода: «лето 2019» стоит
   * среди июльских дат, а не отдельно.
   *
   * **`sharePercent` — доля от всех пользователей.** Знаменатель — живые
   * аккаунты без виртуальных; заказчик просил «2 БЫВАЛЫХ (50,01% от всех)».
   * Считается здесь, а не на клиенте: клиент видит только усечённый список.
   */
  private async relationPeople(
    id: string,
    viewerUserId: string,
  ): Promise<{
    rows: RelationPersonRow[];
    usersTotal: number;
    viewerVisited: boolean;
  }> {
    const [rows, users] = await Promise.all([
      this.dataSource.query(        `WITH trip_hits AS (
           SELECT person.user_id,
                  max(COALESCE(t.starts_at, t.completed_at)) AS last_at
             FROM trips t
             JOIN trip_participants person
               ON person.trip_id = t.id
              AND person.status = 'going'
            WHERE t.completed_at IS NOT NULL
              AND t.cancelled_at IS NULL
              AND ${this.objectInRoute()}
              AND ${this.visibleToViewer()}
            GROUP BY person.user_id
         ),
         visits AS (
           SELECT hit.user_id,
                  hit.last_at,
                  'trip' AS source,
                  NULL::smallint AS visit_year,
                  NULL::smallint AS visit_month,
                  NULL::smallint AS visit_day
             FROM trip_hits hit
           UNION ALL
           SELECT visit.user_id,
                  make_date(
                    visit.visit_year,
                    COALESCE(visit.visit_month, 1),
                    COALESCE(visit.visit_day, 1)
                  ) AS last_at,
                  'manual' AS source,
                  visit.visit_year,
                  visit.visit_month,
                  visit.visit_day
             FROM object_visits visit
            WHERE visit.object_id = $2
              AND NOT EXISTS (
                SELECT 1 FROM trip_hits hit WHERE hit.user_id = visit.user_id
              )
         )
         SELECT visits.user_id AS "id",
                u.display_name AS "displayName",
                u.avatar_url AS "avatarUrl",
                visits.source AS "source",
                visits.last_at AS "lastAt",
                visits.visit_year AS "visitYear",
                visits.visit_month AS "visitMonth",
                visits.visit_day AS "visitDay",
                (visits.source = 'manual' AND visits.user_id = $1) AS "canCancel",
                count(*) OVER() AS "total"
           FROM visits
           JOIN users u ON u.id = visits.user_id
          WHERE u.deleted_at IS NULL
            AND u.is_virtual = false
          ORDER BY visits.last_at DESC NULLS LAST, u.display_name ASC
          LIMIT ${RELATIONS_LIMIT}`,
        [viewerUserId, id],
      ) as Promise<RelationPersonRow[]>,
      this.dataSource.query(
        `SELECT count(*)::int AS "total",
                EXISTS (
                  SELECT 1 FROM object_visits visit
                   WHERE visit.object_id = $1 AND visit.user_id = $2
                ) OR EXISTS (
                  SELECT 1
                    FROM trips t
                    JOIN trip_participants person
                      ON person.trip_id = t.id
                     AND person.user_id = $2
                     AND person.status = 'going'
                   WHERE t.completed_at IS NOT NULL
                     AND t.cancelled_at IS NULL
                     AND (
                       t.goal_object_id = $1
                       OR EXISTS (
                         SELECT 1 FROM trip_route_elements element
                          WHERE element.trip_id = t.id
                            AND element.object_id = $1
                       )
                     )
                ) AS "viewerVisited"
           FROM users
          WHERE deleted_at IS NULL
            AND is_virtual = false`,
        [id, viewerUserId],
      ) as Promise<{ total: number; viewerVisited: boolean }[]>,
    ]);

    return {
      rows,
      usersTotal: users[0]?.total ?? 0,
      viewerVisited: users[0]?.viewerVisited === true,
    };
  }

  /**
   * Объект в маршруте похода. `$2` — id объекта в обоих запросах.
   *
   * Цель и упоминание — не одно и то же («иду на пик, по дороге загляну
   * на Витязь»), но человеку, который открыл объект, нужны оба случая.
   * По `trip_route_elements.object_id` есть отдельный индекс, поэтому
   * `EXISTS` не seq scan.
   */
  private objectInRoute(): string {
    return `(t.goal_object_id = $2
      OR EXISTS (
        SELECT 1 FROM trip_route_elements element
         WHERE element.trip_id = t.id AND element.object_id = $2
      ))`;
  }

  /**
   * Поход виден смотрящему: публичный, свой или тот, где он участник.
   *
   * Копия правила ленты (`TripsService.list`) и публичных разделов профиля.
   * Отдельным методом, а не двумя копиями в запросах: разойдись эти два
   * места — один список показал бы приватный поход, а другой нет. `$1` —
   * id смотрящего в обоих запросах.
   */
  private visibleToViewer(): string {
    return `(t.visibility = 'public'
      OR t.organizer_user_id = $1
      OR EXISTS (
        SELECT 1 FROM trip_participants viewer
         WHERE viewer.trip_id = t.id AND viewer.user_id = $1
      ))`;
  }

  /** `count(*) OVER()` приходит из pg строкой: `bigint` больше `number`. */
  private totalOf(rows: { total: string }[]): number {
    return rows.length === 0 ? 0 : Number(rows[0].total);
  }

  private toRelationTrip(row: RelationTripRow): ObjectRelationTripDto {
    return {
      id: row.id,
      title: row.title,
      participants: row.participants.map((participant) => ({
        id: participant.id,
        displayName: participant.displayName,
      })),
      routePreview: this.routePreview(row.routeText, row.routeObjects),
      startsAt: this.toIso(row.startsAt),
      endsAt: this.toIso(row.endsAt),
      completedAt: this.toIso(row.completedAt),
    };
  }

  /**
   * Маршрут одной строкой: токены заменены именами, разметка снята.
   *
   * В базе маршрут хранится markdown-текстом со ссылками `[[object:N]]`.
   * В плашке под объектом он идёт между участниками и датами, то есть
   * местом на одну строку. Отдавать туда сырой markdown с id — значит
   * показать человеку `[[object:1774]]`; поэтому имена подставляются здесь,
   * а звёздочки, заголовки и маркеры списка снимаются. Длина ограничена
   * `ROUTE_PREVIEW_LIMIT`; полный маршрут остаётся на странице похода.
   *
   * `null` — маршрута нет или после чистки не осталось текста.
   */
  private routePreview(
    routeText: string,
    objects: { id: string; name: string }[],
  ): string | null {
    if (!routeText.trim()) return null;

    const names = new Map(objects.map((object) => [object.id, object.name]));

    const plain = routeText
      .replace(
        /\[\[object:(\d+)\]\]/g,
        (_match, objectId: string) => names.get(objectId) ?? `объект ${objectId}`,
      )
      // Люди в маршруте не упоминаются, но токен не должен доехать до экрана.
      .replace(/\[\[user:[^\]]+\]\]/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*[-*]\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!plain) return null;
    if (plain.length <= ROUTE_PREVIEW_LIMIT) return plain;

    return `${plain.slice(0, ROUTE_PREVIEW_LIMIT - 1).trimEnd()}…`;
  }

  private toRelationPerson(row: RelationPersonRow): ObjectRelationPersonDto {
    return {
      id: row.id,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      source: row.source,
      lastTripAt:
        row.source === 'trip' && row.lastAt !== null
          ? new Date(row.lastAt).toISOString()
          : null,
      visitYear: row.visitYear,
      visitMonth: row.visitMonth,
      visitDay: row.visitDay,
      canCancel: row.canCancel,
    };
  }

  private toIso(value: Date | null): string | null {
    return value === null ? null : new Date(value).toISOString();
  }
}

/**
 * Строки запросов вокруг объекта. Даты `pg` отдаёт `Date`, `bigint` —
 * строкой, поэтому приведение делает сервис, а не шаблон ответа.
 */
interface RelationTripRow {
  id: string;
  title: string;
  participants: { id: string; displayName: string }[];
  routeText: string;
  routeObjects: { id: string; name: string }[];
  startsAt: Date | null;
  endsAt: Date | null;
  completedAt: Date | null;
  total: string;
}

interface RelationPersonRow {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  source: 'trip' | 'manual';
  lastAt: Date | string | null;
  visitYear: number | null;
  visitMonth: number | null;
  visitDay: number | null;
  canCancel: boolean;
  total: string;
}
