import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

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
import { GeoObject } from './entities/geo-object.entity';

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

    return {
      trips: {
        items: trips.rows.map((row) => this.toRelationTrip(row)),
        total: this.totalOf(trips.rows),
      },
      people: {
        items: people.rows.map((row) => this.toRelationPerson(row)),
        total: this.totalOf(people.rows),
      },
    };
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
   * Люди, побывавшие у объекта.
   *
   * `last_trip_at` — дата последнего похода сюда (по ней же сортировка):
   * человек, ходивший трижды, — одна строка, а не три. Дата берётся как
   * `max(COALESCE(starts_at, completed_at))`: завершённый поход без
   * решённых дат существует, и тогда единственная дата — отметка
   * завершения.
   */
  private async relationPeople(
    id: string,
    viewerUserId: string,
  ): Promise<{ rows: RelationPersonRow[] }> {
    const rows = (await this.dataSource.query(
      `WITH hits AS (
         SELECT person.user_id,
                max(COALESCE(t.starts_at, t.completed_at)) AS last_trip_at
           FROM trips t
           JOIN trip_participants person
             ON person.trip_id = t.id
            AND person.status = 'going'
          WHERE t.completed_at IS NOT NULL
            AND t.cancelled_at IS NULL
            AND ${this.objectInRoute()}
            AND ${this.visibleToViewer()}
          GROUP BY person.user_id
       )
       SELECT hits.user_id AS "id",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl",
              hits.last_trip_at AS "lastTripAt",
              count(*) OVER() AS "total"
         FROM hits
         JOIN users u ON u.id = hits.user_id
        WHERE u.deleted_at IS NULL
          AND u.is_virtual = false
        ORDER BY hits.last_trip_at DESC, u.display_name ASC
        LIMIT ${RELATIONS_LIMIT}`,
      [viewerUserId, id],
    )) as RelationPersonRow[];

    return { rows };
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
      lastTripAt: new Date(row.lastTripAt).toISOString(),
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
  lastTripAt: Date;
  total: string;
}
