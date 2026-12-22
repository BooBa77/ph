/**
 * Обмен справочником объектов: выгрузка книги, проверка файла, запись.
 *
 * Три шага намеренно разделены:
 *  1. `exportFile` — книга «как есть», без сети и без записей;
 *  2. `preview` — разбор загруженного файла и план: что создать, что
 *     изменить, где ошибки. В базу не пишет ничего;
 *  3. `apply` — тот же план, повторно посчитанный по свежему состоянию
 *     справочника, и запись одной транзакцией.
 *
 * Превью и запись считают план заново: между «Проверить» и «Применить»
 * могли пройти минуты, и применять устаревший diff вслепую нельзя.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { isAdminUser } from '../calendar/admin';
import { GeoObject } from './entities/geo-object.entity';
import {
  buildSiteBookRows,
  buildSiteBookWorkbook,
  readSiteSnapshot,
} from './objects-book';
import {
  buildObjectsWorkbook,
  OBJECTS_SHEET,
  parseObjectsWorkbook,
  planObjectsImport,
  type ExistingObject,
  type ObjectsExportRow,
  type ObjectsImportItem,
  type ObjectsImportPlan,
} from './objects-xlsx';

/** Ответ превью: итоги по всему файлу и только строки, которые что-то меняют. */
export interface ObjectsImportPreview {
  sheet: string;
  totals: ObjectsImportPlan['totals'];
  items: ObjectsImportItem[];
}

/** Итог применения: сколько записей реально дошло до базы. */
export interface ObjectsImportReport {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  errors: number;
}

@Injectable()
export class ObjectsImportService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Книга обмена.
   *
   * Если есть снимок сайта (`site-objects.json`) — отдаём **сводную**:
   * строки базы и сайта рядом, с готовым действием «создать»/«пропустить»
   * и колонками «Название в БД» / «Название на nature.baikal.ru».
   * Снимка нет — прежняя книга только из базы: админка не падает.
   */
  async exportFile(
    userId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    this.assertAdmin(userId);

    const repository = this.dataSource.getRepository(GeoObject);
    const [objects, regions] = await Promise.all([
      repository
        .createQueryBuilder('object')
        .leftJoinAndSelect('object.parent', 'parent')
        .where('object.deletedAt IS NULL')
        .andWhere(
          'NOT EXISTS (SELECT 1 FROM routes route_mirror WHERE route_mirror.object_id = object.id)',
        )
        .orderBy('object.name', 'ASC')
        .getMany(),
      repository
        .createQueryBuilder('object')
        .select(['object.id', 'object.name'])
        .where('object.type = :type', { type: 'район' })
        .andWhere('object.deletedAt IS NULL')
        .orderBy('object.name', 'ASC')
        .getMany(),
    ]);

    const rows: ObjectsExportRow[] = objects.map((object) => ({
      id: object.id,
      name: object.name,
      nameStressed: object.nameStressed,
      type: object.type,
      url: object.url,
      parentId: object.parentId,
      parentName: object.parent?.name ?? null,
      latitude: object.latitude,
      longitude: object.longitude,
      coordSource: object.coordSource,
      mapScale: object.mapScale,
    }));

    const today = new Date().toISOString().slice(0, 10);
    const snapshot = readSiteSnapshot();

    if (snapshot) {
      const bookRows = buildSiteBookRows(
        rows.filter((row) => row.type !== 'район'),
        regions.map((region) => ({ id: region.id, name: region.name })),
        snapshot,
      );
      const buffer = await buildSiteBookWorkbook(bookRows, snapshot.collectedAt);

      return { buffer, filename: `objects-import-${today}.xlsx` };
    }

    const buffer = await buildObjectsWorkbook(rows);

    return { buffer, filename: `objects-${today}.xlsx` };
  }

  /**
   * Проверить файл, ничего не записывая.
   *
   * `items` фильтруются: «без изменений» и «пропущено» в ответ не идут —
   * админу не нужен список четырёх тысяч строк, где ничего не поменялось.
   * Их количество есть в `totals`.
   */
  async preview(userId: string, buffer: Buffer): Promise<ObjectsImportPreview> {
    this.assertAdmin(userId);

    const rows = await parseObjectsWorkbook(buffer);
    const plan = await this.planFor(rows);

    return {
      sheet: OBJECTS_SHEET,
      totals: plan.totals,
      items: plan.items.filter(
        (item) =>
          item.status === 'create' ||
          item.status === 'update' ||
          item.status === 'error',
      ),
    };
  }

  /**
   * Применить файл.
   *
   * Ошибки в отдельных строках не отменяют остальные: админ уже видел
   * в превью, что часть строк не годится. Запись идёт одной транзакцией,
   * чтобы сбой на середине не оставил справочник наполовину обновлённым.
   */
  async apply(userId: string, buffer: Buffer): Promise<ObjectsImportReport> {
    this.assertAdmin(userId);

    const rows = await parseObjectsWorkbook(buffer);
    const plan = await this.planFor(rows);
    const byRow = new Map(rows.map((row) => [row.rowNumber, row]));

    const writable = plan.items.filter(
      (item) => item.status === 'create' || item.status === 'update',
    );

    let created = 0;
    let updated = 0;

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(GeoObject);

      for (const item of writable) {
        const row = byRow.get(item.rowNumber);
        if (!row) continue;

        const values = {
          name: row.name,
          nameStressed: row.nameStressed,
          type: row.type,
          url: row.url,
          parentId: row.parentId,
          latitude: row.latitude,
          longitude: row.longitude,
          coordSource: row.coordSource,
          mapScale: row.mapScale,
        };

        if (item.status === 'create') {
          // Импортированный объект: автора-пользователя нет (`NULL` —
          // признак nature.baikal.ru), но дата появления в базе есть.
          await repository.save(
            repository.create({ ...values, createdAt: new Date() }),
          );
          created += 1;
        } else if (item.targetId !== null) {
          await repository.update(item.targetId, values);
          updated += 1;
        }
      }
    });

    return {
      created,
      updated,
      unchanged: plan.totals.unchanged,
      skipped: plan.totals.skip,
      errors: plan.totals.error,
    };
  }

  /** Общий шаг: строки файла + текущий справочник → план. */
  private async planFor(
    rows: Awaited<ReturnType<typeof parseObjectsWorkbook>>,
  ): Promise<ObjectsImportPlan> {
    const objects = await this.dataSource
      .getRepository(GeoObject)
      .createQueryBuilder('object')
      .where('object.deletedAt IS NULL')
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM routes route_mirror WHERE route_mirror.object_id = object.id)',
      )
      .getMany();

    const existing = new Map<string, ExistingObject>(
      objects.map((object) => [
        object.id,
        {
          id: object.id,
          name: object.name,
          nameStressed: object.nameStressed,
          type: object.type,
          url: object.url,
          parentId: object.parentId,
          latitude: object.latitude,
          longitude: object.longitude,
          coordSource: object.coordSource,
          mapScale: object.mapScale,
        },
      ]),
    );

    return planObjectsImport(rows, existing, new Set(existing.keys()));
  }

  private assertAdmin(userId: string): void {
    if (!isAdminUser(userId)) {
      throw new ForbiddenException('Раздел только для администратора');
    }
  }
}
