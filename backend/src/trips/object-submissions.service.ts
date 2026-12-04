import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { USER_GROUP, UserGroupsService } from '../users/user-groups.service';
import {
  CreateObjectByResearcherDto,
  RefineObjectCoordinatesDto,
} from './dto/object-submission.dto';
import { GeoObjectDto } from './dto/geo-object.dto';
import { GeoObject } from './entities/geo-object.entity';
import { ProjectHistoryEntry } from './entities/project-history.entity';
import { DISTRICT_OBJECT_TYPE } from './object-types';
import { parseNakarteLink } from './nakarte-link';

/**
 * Картограф уточняет координаты, исследователь добавляет объекты
 * (05.12.2026).
 *
 * Отдельный сервис, а не методы `ObjectsService`: тот обслуживает чтение
 * справочника и списки вокруг объекта, и его юнит-тесты собирают сервис
 * с двумя зависимостями. Права и запись — другая причина изменения,
 * поэтому и отдельный класс.
 *
 * **Право проверяется по группе в базе**, не по флагу в токене. `isAdmin`
 * здесь не помогает: админ — это доступ к книге, а не к полю координат;
 * заказчик выдал эти действия конкретным людям. Картограф и исследователь
 * могут быть одним человеком — группы не исключают друг друга.
 */
@Injectable()
export class ObjectSubmissionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly userGroups: UserGroupsService,
  ) {}

  /**
   * Уточнить координаты ссылкой nakarte.me.
   *
   * Меняются только координаты, источник (`exact`) и масштаб. Имя, тип,
   * родитель и ссылка на «Природу Байкала» остаются: картограф ставит
   * точку, а не переписывает карточку. `exact` не понижается до `scheme`,
   * наоборот — любое уточнение поднимает источник до точного.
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

    return this.dataSource.transaction(async (manager) => {
      const objects = manager.getRepository(GeoObject);
      const object = await objects.findOne({
        where: { id: objectId },
        relations: { parent: true },
      });

      if (object === null) {
        throw new NotFoundException('Объект не найден');
      }

      object.latitude = link.lat;
      object.longitude = link.lng;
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
          latitude: link.lat,
          longitude: link.lng,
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
   * из поля или из подписи единственной путевой точки. Район обязателен
   * и должен быть именно районом: объект без рамки потом не найти, а
   * «родитель-вершина» противоречит модели справочника.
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

    const name = (dto.name?.trim() || link.name?.trim() || '').trim();
    if (name === '') {
      throw new BadRequestException(
        'Укажите название объекта или подпишите точку в ссылке nakarte.me',
      );
    }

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

      const created = objects.create({
        name,
        type: dto.type,
        parentId: dto.parentId,
        latitude: link.lat,
        longitude: link.lng,
        coordSource: 'exact',
        mapScale: link.zoom,
        url: null,
        nameStressed: null,
      });

      const saved = await objects.save(created);
      // Родитель нужен DTO, но сохранять его связью незачем: `parentId`
      // уже записан, а лишний UPDATE по `objects` тут ни к чему.
      saved.parent = parent;

      const actorName = await this.actorName(manager, userId);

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
        },
      });

      return GeoObjectDto.from(saved);
    });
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
