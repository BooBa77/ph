import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { USER_GROUP, UserGroupsService } from '../users/user-groups.service';
import {
  CreateObjectByResearcherDto,
  RefineObjectCoordinatesDto,
  UpdateObjectByAuthorDto,
} from './dto/object-submission.dto';
import { GeoObjectDto } from './dto/geo-object.dto';
import { GeoObject } from './entities/geo-object.entity';
import { ProjectHistoryEntry } from './entities/project-history.entity';
import { Trip } from './entities/trip.entity';
import { TripRouteElement } from './entities/trip-route-element.entity';
import { DISTRICT_OBJECT_TYPE } from './object-types';
import { parseNakarteLink, type NakarteLink } from './nakarte-link';
import {
  NakarteTrackService,
  stripTrackSuffix,
  type NakarteTrackInfo,
} from './nakarte-track';

/**
 * Картограф уточняет координаты, исследователь добавляет объекты,
 * автор правит и удаляет свой объект (05.12.2026).
 *
 * Отдельный сервис, а не методы `ObjectsService`: тот обслуживает чтение
 * справочника и списки вокруг объекта, и его юнит-тесты собирают сервис
 * с двумя зависимостями. Права и запись — другая причина изменения,
 * поэтому и отдельный класс.
 *
 * **Право проверяется по базе**, не по флагу в токене. `isAdmin` здесь
 * не помогает: админ — это доступ к книге, а не к карточке объекта;
 * заказчик выдал действия конкретным людям. Картограф и исследователь
 * могут быть одним человеком — группы не исключают друг друга.
 *
 * Два разных права:
 *  - **картограф** уточняет координаты только у импортированных объектов
 *    (`author_user_id IS NULL`): у объекта, заведённого человеком, точку
 *    ставит его автор;
 *  - **автор** правит и удаляет свой объект целиком, даже если он не
 *    картограф. Чужой объект не правит и картограф.
 */
@Injectable()
export class ObjectSubmissionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly userGroups: UserGroupsService,
    private readonly nakarteTracks: NakarteTrackService,
  ) {}

  /**
   * Уточнить координаты ссылкой nakarte.me.
   *
   * Меняются только координаты, источник (`exact`) и масштаб. Имя, тип,
   * родитель и ссылка на «Природу Байкала» остаются: картограф ставит
   * точку, а не переписывает карточку. `exact` не понижается до `scheme`,
   * наоборот — любое уточнение поднимает источник до точного.
   *
   * Точка берётся из трека (`nktl`), если он есть в ссылке: `m` — центр
   * карты, а не место, куда человек поставил точку (см. `pointFromLink`).
   *
   * **Только импортированные объекты.** Если у объекта есть автор, его
   * координаты меняет автор через `PATCH /objects/:id`: заказчик решил,
   * что чужой картограф в авторский объект не лезет.
   */
  async refineCoordinates(
    userId: string,
    objectId: string,
    dto: RefineObjectCoordinatesDto,
  ): Promise<GeoObjectDto> {
    await this.assertGroup(
      userId,
      USER_GROUP.cartographers,
      'Уточнять координаты может только картограф',
    );

    const errors: string[] = [];
    const link = parseNakarteLink(dto.nakarteUrl, errors);

    if (link === null) {
      throw new BadRequestException(
        errors[0] ?? 'Не удалось разобрать ссылку nakarte.me',
      );
    }

    // Точка — из трека, а не из центра карты: см. `pointFromLink`.
    const point = await this.pointFromLink(link);

    return this.dataSource.transaction(async (manager) => {
      const objects = manager.getRepository(GeoObject);
      const object = await objects.findOne({
        where: { id: objectId },
        relations: { parent: true, author: true },
      });

      if (object === null) {
        throw new NotFoundException('Объект не найден');
      }

      if (object.authorUserId !== null) {
        throw new ForbiddenException(
          'Это объект, созданный человеком: координаты уточняет его автор',
        );
      }

      object.latitude = point.lat;
      object.longitude = point.lng;
      object.coordSource = 'exact';
      if (link.zoom !== null) object.mapScale = link.zoom;

      const saved = await objects.save(object);
      const actorName = await this.actorName(manager, userId);

      await manager.getRepository(ProjectHistoryEntry).save({
        event: 'object_coordinates_refined',
        actorUserId: userId,
        actorName,
        objectId: saved.id,
        objectName: saved.name,
        details: {
          latitude: point.lat,
          longitude: point.lng,
          mapScale: link.zoom,
          nakarteUrl: dto.nakarteUrl,
        },
      });

      return GeoObjectDto.from(saved);
    });
  }

  /**
   * Добавить объект по ссылке nakarte.me.
   *
   * Исследователь называет тип и район, а точку берёт из ссылки. Имя —
   * из поля, из подписи единственной путевой точки `nktp` или из трека
   * `nktl` (сервер сходит на `tracks.nakarte.me` и разберёт protobuf).
   * Район обязателен и должен быть именно районом: объект без рамки потом
   * не найти, а «родитель-вершина» противоречит модели справочника.
   *
   * **Сеть не блокирует создание.** Если имя введено руками, недоступный
   * nakarte — не повод отказывать: объект создастся по координатам из
   * центра карты (`m`). Запрос за треком нужен только когда имени нет
   * или когда из трека можно взять точку.
   *
   * Запись объекта и запись истории — одна транзакция: история не должна
   * говорить «добавил», если объект не создался.
   */
  async createObject(
    userId: string,
    dto: CreateObjectByResearcherDto,
  ): Promise<GeoObjectDto> {
    await this.assertGroup(
      userId,
      USER_GROUP.researchers,
      'Добавлять объекты может только исследователь',
    );

    const errors: string[] = [];
    const link = parseNakarteLink(dto.nakarteUrl, errors);

    if (link === null) {
      throw new BadRequestException(
        errors[0] ?? 'Не удалось разобрать ссылку nakarte.me',
      );
    }

    if (link.pointCount > 1) {
      throw new BadRequestException(
        'В ссылке несколько точек — оставьте одну, по которой создаётся объект',
      );
    }

    const manualName = dto.name?.trim() ?? '';
    const track =
      link.trackId !== null && (manualName === '' || link.pointCount === 0)
        ? await this.nakarteTracks.resolve(link.trackId)
        : null;

    const name = this.resolveName(manualName, link.name, track);
    if (name === '') {
      throw new BadRequestException(
        'Укажите название объекта: в ссылке нет подписи, а имя трека получить не удалось',
      );
    }

    // Точка — из трека, а не из центра карты: см. `pointFromLink`.
    // Трек для имени уже разрешён выше, второй запрос не нужен.
    const point = await this.pointFromLink(link, track);

    return this.dataSource.transaction(async (manager) => {
      const objects = manager.getRepository(GeoObject);
      const parent = await objects.findOne({ where: { id: dto.parentId } });

      if (parent === null) {
        throw new BadRequestException(
          'Район не найден — выберите район из справочника',
        );
      }

      if (parent.type !== DISTRICT_OBJECT_TYPE) {
        throw new BadRequestException(
          `Родитель должен быть районом, а не «${parent.type}»`,
        );
      }

      const duplicate = await objects
        .createQueryBuilder('object')
        .where('LOWER(object.name) = LOWER(:name)', { name })
        .andWhere('LOWER(object.type) = LOWER(:type)', { type: dto.type })
        .andWhere('object.parentId = :parentId', { parentId: dto.parentId })
        .getOne();

      if (duplicate !== null) {
        throw new ConflictException(
          `Такой объект уже есть в справочнике (ID ${duplicate.id}) — это не новый`,
        );
      }

      const author = await manager.getRepository(User).findOne({
        where: { id: userId },
      });
      const createdAt = new Date();

      const created = objects.create({
        name,
        type: dto.type,
        parentId: dto.parentId,
        latitude: point.lat,
        longitude: point.lng,
        coordSource: 'exact',
        mapScale: link.zoom,
        url: null,
        nameStressed: null,
        authorUserId: userId,
        createdAt,
      });

      const saved = await objects.save(created);
      // Родитель нужен DTO, но сохранять его связью незачем: `parentId`
      // уже записан, а лишний UPDATE по `objects` тут ни к чему.
      saved.parent = parent;
      saved.author = author;

      const actorName = author?.displayName ?? 'Неизвестный';

      await manager.getRepository(ProjectHistoryEntry).save({
        event: 'object_created',
        actorUserId: userId,
        actorName,
        objectId: saved.id,
        objectName: saved.name,
        details: {
          type: saved.type,
          parentId: saved.parentId,
          latitude: saved.latitude,
          longitude: saved.longitude,
          mapScale: saved.mapScale,
          nakarteUrl: dto.nakarteUrl,
          trackId: link.trackId,
        },
      });

      return GeoObjectDto.from(saved);
    });
  }

  /**
   * Правка своего объекта автором.
   *
   * Автор — единственный, кто меняет карточку. Тип и район проверяются
   * теми же правилами, что при создании: точка и район, иначе справочник
   * развалится. Дубль по имени+типу+району (кроме самого объекта) — 409:
   * две одинаковые вершины в одном районе не нужны.
   *
   * `nakarteUrl` — необязательная новая точка: автор мог ошибиться местом,
   * а картографу его объект править нельзя. Координаты обновляются только
   * по явно переданной ссылке, иначе остаются как были.
   */
  async updateObject(
    userId: string,
    objectId: string,
    dto: UpdateObjectByAuthorDto,
  ): Promise<GeoObjectDto> {
    if (
      dto.name === undefined &&
      dto.type === undefined &&
      dto.parentId === undefined &&
      dto.nakarteUrl === undefined
    ) {
      throw new BadRequestException('Нечего менять: передайте хотя бы одно поле');
    }

    const link =
      dto.nakarteUrl !== undefined
        ? this.parseRequiredLink(dto.nakarteUrl)
        : null;

    // Точка — из трека, а не из центра карты: см. `pointFromLink`.
    const point = link === null ? null : await this.pointFromLink(link);

    return this.dataSource.transaction(async (manager) => {
      const objects = manager.getRepository(GeoObject);
      const object = await objects.findOne({
        where: { id: objectId },
        relations: { parent: true, author: true },
      });

      if (object === null) {
        throw new NotFoundException('Объект не найден');
      }

      this.assertAuthor(object, userId);

      const changes: Array<Record<string, unknown>> = [];

      if (dto.name !== undefined) {
        const name = dto.name.trim();
        if (name === '') {
          throw new BadRequestException('Название не может быть пустым');
        }

        if (name !== object.name) {
          changes.push({ field: 'name', from: object.name, to: name });
          object.name = name;
        }
      }

      if (dto.type !== undefined && dto.type !== object.type) {
        changes.push({ field: 'type', from: object.type, to: dto.type });
        object.type = dto.type;
      }

      if (dto.parentId !== undefined && dto.parentId !== object.parentId) {
        const parent = await objects.findOne({ where: { id: dto.parentId } });

        if (parent === null) {
          throw new BadRequestException(
            'Район не найден — выберите район из справочника',
          );
        }

        if (parent.type !== DISTRICT_OBJECT_TYPE) {
          throw new BadRequestException(
            `Родитель должен быть районом, а не «${parent.type}»`,
          );
        }

        changes.push({
          field: 'parentId',
          from: object.parentId,
          to: dto.parentId,
        });
        object.parentId = dto.parentId;
        object.parent = parent;
      }

      if (link !== null && point !== null) {
        changes.push({
          field: 'coordinates',
          from: { lat: object.latitude, lng: object.longitude },
          to: { lat: point.lat, lng: point.lng },
        });
        object.latitude = point.lat;
        object.longitude = point.lng;
        object.coordSource = 'exact';
        if (link.zoom !== null) object.mapScale = link.zoom;
      }

      const duplicate = await objects
        .createQueryBuilder('object')
        .where('LOWER(object.name) = LOWER(:name)', { name: object.name })
        .andWhere('LOWER(object.type) = LOWER(:type)', { type: object.type })
        .andWhere('object.parentId = :parentId', { parentId: object.parentId })
        .andWhere('object.id <> :id', { id: object.id })
        .getOne();

      if (duplicate !== null) {
        throw new ConflictException(
          `Такой объект уже есть в справочнике (ID ${duplicate.id}) — это не новый`,
        );
      }

      // Правка теми же значениями — не событие. Иначе история заполнялась
      // бы строками «изменил имя на то же самое».
      if (changes.length === 0) {
        return GeoObjectDto.from(object);
      }

      const saved = await objects.save(object);
      const actorName = await this.actorName(manager, userId);

      await manager.getRepository(ProjectHistoryEntry).save({
        event: 'object_updated',
        actorUserId: userId,
        actorName,
        objectId: saved.id,
        objectName: saved.name,
        details: { changes },
      });

      return GeoObjectDto.from(saved);
    });
  }

  /**
   * Удалить свой объект.
   *
   * Удаление — физическое, но только когда на объект ничего не ссылается:
   * дети (`ON DELETE RESTRICT`), цель похода, элемент маршрута и упоминание
   * `[[object:N]]` в тексте (это ловит триггер `trg_objects_prevent_delete`).
   * Проверяем заранее, чтобы человек получил понятное «почему нельзя»,
   * а не 500 от базы. Гонку всё равно прикрываем: ошибку базы превращаем
   * в 409.
   *
   * Событие `object_deleted` пишется в той же транзакции и хранит снимок
   * имени и данных: после удаления `project_history.object_id` станет
   * `NULL`, и без снимка история потеряла бы смысл.
   */
  async deleteObject(userId: string, objectId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const objects = manager.getRepository(GeoObject);
      const object = await objects.findOne({
        where: { id: objectId },
        relations: { parent: true, author: true },
      });

      if (object === null) {
        throw new NotFoundException('Объект не найден');
      }

      this.assertAuthor(object, userId);

      const [children, goalTrips, routeTrips, routeElements] =
        await Promise.all([
          objects.count({ where: { parentId: object.id } }),
          manager.getRepository(Trip).count({
            where: { goalObjectId: object.id },
          }),
          manager
            .getRepository(Trip)
            .createQueryBuilder('trip')
            .where('trip.routeText LIKE :pattern', {
              pattern: `%[[object:${object.id}]]%`,
            })
            .getCount(),
          manager.getRepository(TripRouteElement).count({
            where: { objectId: object.id },
          }),
        ]);

      const blockers: string[] = [];
      if (children > 0) {
        blockers.push(`у него ${children} дочерних объектов`);
      }
      if (goalTrips > 0) {
        blockers.push(`он указан целью ${goalTrips} походов`);
      }
      if (routeTrips > 0 || routeElements > 0) {
        blockers.push('он упомянут в маршрутах походов');
      }

      if (blockers.length > 0) {
        throw new ConflictException(
          `Объект удалить нельзя: ${blockers.join(', ')}. Сначала уберите ссылки.`,
        );
      }

      const actorName = await this.actorName(manager, userId);

      await manager.getRepository(ProjectHistoryEntry).save({
        event: 'object_deleted',
        actorUserId: userId,
        actorName,
        objectId: object.id,
        objectName: object.name,
        details: {
          type: object.type,
          parentId: object.parentId,
          latitude: object.latitude,
          longitude: object.longitude,
          coordSource: object.coordSource,
          mapScale: object.mapScale,
          url: object.url,
          authorUserId: object.authorUserId,
          createdAt: object.createdAt?.toISOString() ?? null,
        },
      });

      try {
        await objects.delete({ id: object.id });
      } catch (error) {
        if (error instanceof QueryFailedError) {
          throw new ConflictException(
            'Объект удалить нельзя: на него ещё ссылаются. Сначала уберите ссылки.',
          );
        }
        throw error;
      }
    });
  }

  /**
   * Точка из ссылки nakarte.me.
   *
   * `m=зум/широта/долгота` — это **центр карты**, а не точка. Когда человек
   * двигает точку инструментом Move и жмёт «Copy link for tracks», nakarte
   * отправляет трек на свой сервер и кладёт в ссылку `nktl`; сама точка
   * остаётся в треке (первая путевая), а `m` — там, где была карта.
   * 05.12.2026 на этом картограф получил объект примерно в 190 м от точки,
   * которую поставил: сервер брал центр карты.
   *
   * Поэтому точка берётся из трека, если он есть и в ссылке нет своей
   * путевой точки `nktp` (её человек поставил осознанно). Трек, который
   * не прочитался, — не повод отказывать: остаётся центр карты, как было
   * до этой правки.
   *
   * `track` передаётся, когда его уже разрешили ради имени: второй запрос
   * к `tracks.nakarte.me` ни к чему.
   */
  private async pointFromLink(
    link: NakarteLink,
    track?: NakarteTrackInfo | null,
  ): Promise<{ lat: number; lng: number }> {
    if (link.pointCount === 0 && link.trackId !== null) {
      const resolved =
        track === undefined
          ? await this.nakarteTracks.resolve(link.trackId)
          : track;

      if (resolved?.lat != null && resolved.lng != null) {
        return { lat: resolved.lat, lng: resolved.lng };
      }
    }

    return { lat: link.lat, lng: link.lng };
  }

  private parseRequiredLink(text: string) {
    const errors: string[] = [];
    const link = parseNakarteLink(text, errors);

    if (link === null) {
      throw new BadRequestException(
        errors[0] ?? 'Не удалось разобрать ссылку nakarte.me',
      );
    }

    return link;
  }

  /**
   * Имя нового объекта: рука человека важнее ссылки, ссылка важнее трека.
   * У трека два имени — подпись точки и имя трека; первое и есть объект.
   */
  private resolveName(
    manualName: string,
    pointName: string | null,
    track: NakarteTrackInfo | null,
  ): string {
    if (manualName !== '') return manualName;
    if (pointName !== null && pointName.trim() !== '') return pointName.trim();

    const trackPoint = track?.pointName;
    if (trackPoint !== null && trackPoint !== undefined && trackPoint !== '') {
      return trackPoint.trim();
    }

    const trackName = track?.trackName;
    if (trackName !== null && trackName !== undefined && trackName !== '') {
      return stripTrackSuffix(trackName);
    }

    return '';
  }

  private assertAuthor(object: GeoObject, userId: string): void {
    if (object.authorUserId === null) {
      throw new ForbiddenException(
        'Это объект с nature.baikal.ru: карточку не правит никто, координаты уточняет картограф',
      );
    }

    if (object.authorUserId !== userId) {
      throw new ForbiddenException('Править объект может только его автор');
    }
  }

  private async assertGroup(
    userId: string,
    code: typeof USER_GROUP.cartographers | typeof USER_GROUP.researchers,
    message: string,
  ): Promise<void> {
    const allowed = await this.userGroups.isMember(userId, code);
    if (!allowed) throw new ForbiddenException(message);
  }

  /**
   * Имя актора на момент события. Если человека уже нет в базе (мягкое
   * удаление или гонка), история всё равно должна записаться: лучше
   * «Неизвестный», чем потерянное событие.
   */
  private async actorName(
    manager: EntityManager,
    userId: string,
  ): Promise<string> {
    const user = await manager.getRepository(User).findOne({
      where: { id: userId },
    });

    return user?.displayName ?? 'Неизвестный';
  }
}
