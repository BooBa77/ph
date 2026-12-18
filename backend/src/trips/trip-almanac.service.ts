import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import {
  AlmanacEntryDto,
  TripAlmanacDto,
  type CreateAlmanacEntryDto,
  type UpdateAlmanacEntryDto,
} from './dto/trip-almanac.dto';
import {
  ImpressionDto,
  TripImpressionsDto,
  type SaveImpressionDto,
} from './dto/trip-impressions.dto';
import { AlmanacPhotoDto } from './dto/almanac-photo.dto';
import type { AlmanacPlacement } from './entities/trip-almanac-entry.entity';
import { TripAlmanacSnapshot } from './entities/trip-almanac-snapshot.entity';
import { TripImpression } from './entities/trip-impression.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import { returningRows } from './query-rows';
import { NotificationsService } from './notifications.service';
import { notifyAlmanacUpdated } from './trip-almanac-notify';
import {
  mergeImpressionsIntoSnapshot,
  writeAlmanacSnapshot,
} from './trip-almanac-build';
import { TripCoverService } from './trip-cover.service';
import { TripEventsService } from './trip-events.service';
import { TripPhotosService } from './trip-photos.service';
import type { Trip } from './entities/trip.entity';
import { TripsService } from './trips.service';

/**
 * Альманах похода — секция «Гостевой» (22.11.2026).
 *
 * Заказчик переделал прежнюю вкладку:
 *
 * 1. «Всё таки не будем создавать отдельную вкладку Альманах. Сделаем это
 *    секцией в Гостевой».
 * 2. «Формирует и редактирует альманах только админ похода (организатор),
 *    ему доступна кнопочка „Удалить запись“».
 * 3. «Участникам в альманахе можно выбирать место вставки воспоминания —
 *    день похода (номер, не дата), до похода, без указания дня».
 * 4. «На каждый день отводим одну запись участнику, после создания он может
 *    её редактировать/дописывать, положение её после редактирования
 *    не изменяется».
 *
 * Отсюда разделение прав:
 *
 * - **читать** — кто видит поход, включая гостя (альманах — общий текст,
 *   и в него попадает только то, что авторы разрешили);
 * - **писать воспоминание и править своё** — участник похода;
 * - **удалять любую строку** — только организатор. Для записи дневника
 *   «удалить» значит снять пометку «в альманах»: личный текст автора
 *   не стирается, а слот воспоминания освобождается.
 *
 * **Альманах — снимок (12.12.2026, `almanac.md` §7).** Заказчик уточнил
 * модель 07.12.2026: собранный автором похода текст — это копия на момент
 * сборки, а не живая выборка. Участник правит свою запись или воспоминание
 * когда угодно, но в снимок правка попадает только после пересборки.
 * Гость видит **только снимок**: живые строки и неодобренное ему не
 * отдаются. Поэтому `entries` — рабочий список участников и автора,
 * `snapshot` — то, что читают все.
 *
 * **Фото записей в альманах не идут** (уточнение заказчика 06.12.2026).
 * В Альманахе остаётся одно итоговое фото — обложка `trips.photo_url`;
 * сетка фото под дневниковыми строками убрана. Таблица
 * `trip_diary_photos` и фото в Дневнике при этом остаются: личные фото
 * записи — часть дневника, а не общего текста. Поэтому выдача альманаха
 * больше не читает `trip_diary_photos` вовсе.
 */
@Injectable()
export class TripAlmanacService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly trips: TripsService,
    /** Уведомления правой панели: «Альманах» — карточка, а не сообщение. */
    private readonly notifications: NotificationsService,
    /**
     * Живые события похода (11.12.2026): «Гостевая» другого человека
     * перечитывает альманах без перезагрузки. Интерфейс — в
     * `TripEventsService`, `scope = 'almanac'`.
     */
    private readonly events: TripEventsService,
    /**
     * Фото воспоминаний (12.12.2026): выдача `photos` у строк и счётчик
     * изображений человека на поход.
     */
    private readonly photos: TripPhotosService,
    /** Предложения обложки — секция «Фото похода» в том же Альманахе. */
    private readonly cover: TripCoverService,
  ) {}

  /**
   * Альманах целиком.
   *
   * До завершения похода — `409`: записи ещё пишутся, а «до похода» и дни
   * ещё не сложились в историю. Порядок строк экран собирает сам: день
   * дневниковой записи считается в часовом поясе смотрящего, а не сервера.
   */
  async getAlmanac(userId: string, tripId: number): Promise<TripAlmanacDto> {
    const manager = this.dataSource.manager;
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    const participant = await manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    const canWrite = participant !== null && participant.status !== 'declined';
    const canManage = trip.organizerUserId === userId;

    /**
     * Кто видит черновики (12.12.2026). Участник и автор работают с живым
     * списком: правят воспоминания и помечают дневники. Гость и человек,
     * вышедший из похода, получают только снимок — «черновики
     * и неодобренное гостям не показываем» (решение 07.12.2026).
     */
    const seesDrafts = canWrite || canManage;

    /**
     * Фото и обложки (12.12.2026): счётчик человека на поход, список
     * предложений и итоговая обложка. Гостю предложения не отдаются —
     * он видит только `photoUrl` (решение владельца).
     */
    const [snapshot, entries, photoCount, cover] = await Promise.all([
      manager.findOne(TripAlmanacSnapshot, {
        where: { tripId: trip.id },
      }),
      seesDrafts
        ? this.loadEntries(manager, trip.id, userId, canManage)
        : Promise.resolve([] as AlmanacEntryDto[]),
      this.photos.countPersonPhotos(trip.id, userId),
      this.cover.getCover(userId, tripId),
    ]);

    return TripAlmanacDto.from(
      trip,
      entries,
      { canWrite, canManage },
      { photoCount, cover },
      snapshot,
    );
  }

  /**
   * Собрать или пересобрать снимок альманаха (12.12.2026).
   *
   * С 12.12.2026 снимок собирается **автоматически при завершении похода**
   * (`TripsService.complete`), поэтому эта ручка — исправление: автор
   * похода может пересобрать альманах, если что-то не вошло. Права
   * остались прежними — собирает только автор.
   *
   * Источник — записи дневников с пометкой «в альманах», воспоминания
   * и впечатления. Строки копируются в `items` со значениями на момент
   * сборки: правка участника снимок не меняет.
   *
   * Повторная сборка без правок даёт **тот же список** (порядок — по дате,
   * затем по id): меняется только `built_at`. Поэтому уведомление уходит
   * лишь тогда, когда содержимое снимка действительно изменилось —
   * иначе «пересобрать» дважды подряд слало бы карточку о том же самом.
   *
   * Впечатления, вошедшие в снимок, получают `in_snapshot = true`: с этого
   * момента они в альманахе.
   */
  async buildAlmanac(
    userId: string,
    tripId: number,
  ): Promise<TripAlmanacDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (String(trip.organizerUserId) !== String(userId)) {
      throw new ForbiddenException(
        'Собирать альманах может только автор похода',
      );
    }

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    const changed = await writeAlmanacSnapshot(
      this.dataSource,
      trip.id,
      userId,
    );

    if (changed) {
      await this.notifyAlmanac(trip, userId);
    }

    this.events.emitAlmanac(String(trip.id), userId);

    return this.getAlmanac(userId, tripId);
  }

  /**
   * «Впечатления» — поле внутри Альманаха (12.12.2026).
   *
   * Одно сообщение на участника: своё человек видит и правит, чужое —
   * в альманахе. Отдельной секции «Впечатления» нет (решение заказчика
   * 12.12.2026): поле живёт в Альманахе, а опубликованные сообщения —
   * его последние строки. Гостю поле не нужно, но ручка не врёт:
   * `canWrite` у него `false`, `mine` — `null`.
   */
  async getImpressions(
    userId: string,
    tripId: number,
  ): Promise<TripImpressionsDto> {
    const manager = this.dataSource.manager;
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    const participant = await manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    /**
     * Автор похода пишет всегда, даже без строки в составе: у отменённого
     * похода состава может не быть вовсе (26.11.2026, §4.6), а альманах
     * подготовки ему открыт — как и воспоминания.
     */
    const canWrite =
      String(trip.organizerUserId) === String(userId) ||
      (participant !== null && participant.status !== 'declined');

    const [mine, snapshot] = await Promise.all([
      manager.findOne(TripImpression, {
        where: { tripId: trip.id, userId },
      }),
      manager.findOne(TripAlmanacSnapshot, {
        where: { tripId: trip.id },
      }),
    ]);

    return {
      tripId: trip.id,
      canWrite,
      canManage: String(trip.organizerUserId) === String(userId),
      snapshotBuiltAt: snapshot ? snapshot.builtAt.toISOString() : null,
      mine: mine ? ImpressionDto.from(mine) : null,
    };
  }

  /**
   * Сохранить своё впечатление — upsert по `(trip_id, user_id)`.
   *
   * Отдельной ручки создания нет: «одно сообщение на участника» значит,
   * что второе «Отправить» дописывает то же впечатление, а не заводит
   * ленту.
   *
   * С 12.12.2026 впечатление **публикуется сразу**: после записи строки
   * оно дописывается в снимок (`mergeImpressionsIntoSnapshot`). Раньше
   * ждало пересборки автора, но заказчик решил, что итоги и благодарности
   * должны появляться в альманахе без ручного действия. Копии дневников
   * и воспоминаний при этом не трогаются — обновляются только строки
   * впечатлений.
   */
  async saveImpression(
    userId: string,
    tripId: number,
    dto: SaveImpressionDto,
  ): Promise<TripImpressionsDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    if (String(trip.organizerUserId) !== String(userId)) {
      await this.assertParticipant(trip.id, userId);
    }

    const body = dto.body.trim();
    if (body.length === 0) {
      throw new BadRequestException('Впечатление не может быть пустым');
    }

    await this.dataSource.query(
      `INSERT INTO trip_impressions (trip_id, user_id, body, created_at, updated_at)
       VALUES ($1, $2, $3, now(), now())
       ON CONFLICT (trip_id, user_id) DO UPDATE
          SET body = EXCLUDED.body,
              updated_at = now()`,
      [trip.id, userId, body],
    );

    // Впечатление публикуется без пересборки — только строки впечатлений.
    await mergeImpressionsIntoSnapshot(this.dataSource, trip.id, userId);

    await this.notifyAlmanac(trip, userId);
    this.events.emitAlmanac(String(trip.id), userId);

    return this.getImpressions(userId, tripId);
  }

  /**
   * Создать воспоминание в выбранном слоте.
   *
   * Слот — это `(placement, dayIndex)`: на каждый день у человека одна
   * запись, «до похода» и «в конце» — тоже по одной. Повтор упирается
   * в уникальный индекс; `ON CONFLICT DO NOTHING` превращает гонку двух
   * вкладок в понятный `409`, а не в 500 от базы.
   */
  async createEntry(
    userId: string,
    tripId: number,
    dto: CreateAlmanacEntryDto,
  ): Promise<TripAlmanacDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    /**
     * Организатор пишет всегда, даже если не числится в составе: у отменённой
     * «Мечты» состава нет вовсе (26.11.2026, §4.6), а альманах подготовки
     * ей открыт — и первое слово там его. У обычного похода организатор
     * и так участник, так что проверка ничего не ослабляет.
     */
    if (trip.organizerUserId !== userId) {
      await this.assertParticipant(trip.id, userId);
    }

    const body = dto.body.trim();
    if (body.length === 0) {
      throw new BadRequestException('Воспоминание не может быть пустым');
    }

    const dayIndex = this.dayIndexOf(dto.placement, dto.dayIndex);

    const inserted = returningRows<{ id: string }>(
      await this.dataSource.query(
        `INSERT INTO trip_almanac_entries
           (trip_id, user_id, placement, day_index, body, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, now(), now())
         ON CONFLICT (trip_id, user_id, placement, day_index) DO NOTHING
         RETURNING id`,
        [trip.id, userId, dto.placement, dayIndex, body],
      ),
    );

    if (inserted.length === 0) {
      throw new ConflictException(
        dto.placement === 'day'
          ? 'На этот день у тебя уже есть воспоминание — открой его и допиши'
          : 'Такое воспоминание у тебя уже есть — открой его и допиши',
      );
    }

    /**
     * Снимок обновляется сразу (12.12.2026): ручной пересборки больше нет,
     * и запись, написанная после завершения похода, должна появиться
     * в альманахе у всех, включая гостя. Копия при этом остаётся копией —
     * просто её пересобирает сервер, а не кнопка автора.
     */
    await writeAlmanacSnapshot(
      this.dataSource,
      trip.id,
      String(trip.organizerUserId),
    );

    await this.notifyAlmanac(trip, userId, { created: true });
    this.events.emitAlmanac(String(trip.id), userId);

    return this.getAlmanac(userId, tripId);
  }

  /**
   * Дописать своё воспоминание.
   *
   * Место вставки не меняется — «положение её после редактирования
   * не изменяется». Поэтому `placement`/`dayIndex` из тела не читаются
   * вовсе: даже если клиент пришлёт их, строка останется на месте.
   */
  async updateEntry(
    userId: string,
    tripId: number,
    entryId: string,
    dto: UpdateAlmanacEntryDto,
  ): Promise<TripAlmanacDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.completedAt === null) {
      throw new ConflictException(
        'Альманах доступен после завершения похода',
      );
    }

    const body = dto.body.trim();
    if (body.length === 0) {
      throw new BadRequestException('Воспоминание не может быть пустым');
    }

    const rows = returningRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE trip_almanac_entries
            SET body = $1, updated_at = now()
          WHERE id = $2 AND trip_id = $3 AND user_id = $4
        RETURNING id`,
        [body, entryId, trip.id, userId],
      ),
    );

    if (rows.length === 0) {
      throw new NotFoundException('Воспоминание не найдено');
    }

    // Правка тоже сразу в снимке: ручной пересборки нет (12.12.2026).
    await writeAlmanacSnapshot(
      this.dataSource,
      trip.id,
      String(trip.organizerUserId),
    );

    await this.notifyAlmanac(trip, userId);
    this.events.emitAlmanac(String(trip.id), userId);

    return this.getAlmanac(userId, tripId);
  }

  /**
   * Удалить строку альманаха — право организатора.
   *
   * - **Воспоминание** удаляется физически, и слот освобождается: участник
   *   может написать заново (заказчик: «участник может заново написать»).
   * - **Запись дневника** не стирается: это личный текст автора. Снимается
   *   только пометка «в альманах», и строка уходит из общего текста.
   *   `updated_at` записи при этом не трогаем: его ставит устройство автора,
   *   и серверная правка сломала бы правило «побеждает более поздняя правка»
   *   — следующая же правка с телефона не применилась бы.
   *
   * Результат обоих запросов разбирается `returningRows` (`query-rows.ts`):
   * для `DELETE`/`UPDATE` TypeORM отдаёт пару `[rows, rowCount]`, и проверка
   * по длине пары не отличила бы «удалили» от «нечего удалять».
   *
   * Уведомление здесь не рассылается: удаление — это уборка организатора,
   * а не новое воспоминание. Заказчик просил уведомлять о правках, иначе
   * участники получали бы письмо на каждое удаление.
   */
  async deleteEntry(
    userId: string,
    tripId: number,
    entryId: string,
  ): Promise<TripAlmanacDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException('Удалять записи альманаха может только организатор');
    }

    // Файлы фото воспоминания уходят после коммита: строки снимет каскад,
    // а на диске надо убрать то, что уже никто не откроет.
    const photoUrls = await this.photos.listAlmanacPhotoUrls(trip.id, entryId);

    const removed = returningRows<{ id: string }>(
      await this.dataSource.query(
        `DELETE FROM trip_almanac_entries
          WHERE id = $1 AND trip_id = $2
        RETURNING id`,
        [entryId, trip.id],
      ),
    );

    if (removed.length === 0) {
      const unmarked = returningRows<{ id: string }>(
        await this.dataSource.query(
          `UPDATE trip_diary_entries
              SET shared_with_trip = false
            WHERE id = $1 AND trip_id = $2 AND shared_with_trip
          RETURNING id`,
          [entryId, trip.id],
        ),
      );

      if (unmarked.length === 0) {
        throw new NotFoundException('Запись альманаха не найдена');
      }
    } else if (photoUrls.length > 0) {
      // Воспоминание удалено — его фото тоже. Файлы убираем после того,
      // как база приняла удаление.
      await this.photos.removePhotoFiles(photoUrls);
    }

    // Удаление и снятие пометки меняют снимок — пересобираем его сразу:
    // кнопки пересборки больше нет (12.12.2026).
    await writeAlmanacSnapshot(
      this.dataSource,
      trip.id,
      String(trip.organizerUserId),
    );

    // «Гостевая» у других участников перечитывает альманах, а не ждёт
    // перезагрузки.
    this.events.emitAlmanac(String(trip.id), userId);

    return this.getAlmanac(userId, tripId);
  }

  /**
   * «Альманах похода обновлён» — карточка получателям (24.11.2026).
   *
   * Личного сообщения больше нет: панель читает уведомления, и двойная
   * запись выключена (§14.4 п.2). Кадр `message` тоже не нужен — сообщения
   * не существует; о карточке подписчиков извещает сам
   * `notifyAlmanacUpdated` (`notifications.emitChanged` после записи).
   */
  private async notifyAlmanac(
    trip: Trip,
    userId: string,
    options: { created?: boolean } = {},
  ): Promise<void> {
    await notifyAlmanacUpdated(
      this.dataSource,
      this.notifications,
      trip,
      userId,
      options,
    );
  }

  /** Участник похода, а не отказавшийся. */
  private async assertParticipant(tripId: string, userId: string): Promise<void> {
    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId, userId },
    });

    if (!participant || participant.status === 'declined') {
      throw new ForbiddenException('Альманах похода доступен только его участникам');
    }
  }

  /** Согласованность места и номера дня: `day` требует дня, остальным он запрещён. */
  private dayIndexOf(
    placement: AlmanacPlacement,
    dayIndex: number | undefined,
  ): number {
    if (placement === 'day') {
      if (dayIndex === undefined) {
        throw new BadRequestException('Для воспоминания дня нужен его номер');
      }

      return dayIndex;
    }

    return 0;
  }

  /** Строки альманаха одним чтением: помеченные дневники и воспоминания. */
  private async loadEntries(
    manager: EntityManager,
    tripId: string,
    viewerId: string,
    canManage: boolean,
  ): Promise<AlmanacEntryDto[]> {
    const diaryRows = (await manager.query(
      `SELECT e.id,
              e.body,
              e.created_at  AS "createdAt",
              e.user_id     AS "userId",
              u.display_name AS "displayName",
              u.avatar_url   AS "avatarUrl"
         FROM trip_diary_entries e
         JOIN users u ON u.id = e.user_id
        WHERE e.trip_id = $1
          AND e.shared_with_trip
          AND e.deleted_at IS NULL
        ORDER BY e.created_at ASC, e.id ASC`,
      [tripId],
    )) as Array<Record<string, unknown>>;

    const memoryRows = (await manager.query(
      `SELECT a.id,
              a.body,
              a.created_at  AS "createdAt",
              a.updated_at  AS "updatedAt",
              a.placement,
              a.day_index   AS "dayIndex",
              a.user_id     AS "userId",
              u.display_name AS "displayName",
              u.avatar_url   AS "avatarUrl"
         FROM trip_almanac_entries a
         JOIN users u ON u.id = a.user_id
        WHERE a.trip_id = $1
        ORDER BY a.created_at ASC, a.id ASC`,
      [tripId],
    )) as Array<Record<string, unknown>>;

    /**
     * Фото воспоминаний одним чтением (12.12.2026), без N+1: строк
     * в походе немного, а фото у каждой — до десяти. У дневниковых строк
     * поля `photos` нет вовсе: их фото остаются личными.
     */
    const photoRows = (await manager.query(
      `SELECT a.id, a.entry_id AS "entryId", p.url, a.position
         FROM trip_almanac_photos a
         JOIN photos p ON p.id = a.photo_id
        WHERE a.trip_id = $1
        ORDER BY a.position ASC, a.id ASC`,
      [tripId],
    )) as Array<{
      id: string;
      entryId: string;
      url: string;
      position: number;
    }>;

    const photosByEntry = new Map<string, AlmanacPhotoDto[]>();
    for (const row of photoRows) {
      const list = photosByEntry.get(row.entryId) ?? [];
      list.push(
        AlmanacPhotoDto.from({
          id: row.id,
          url: row.url,
          position: row.position,
        }),
      );
      photosByEntry.set(row.entryId, list);
    }

    // SQL уже сортирует, но ответ не должен зависеть от порядка строк:
    // сетка на экране рисуется по `position`.
    for (const list of photosByEntry.values()) {
      list.sort((left, right) => left.position - right.position);
    }

    const author = (row: Record<string, unknown>) => ({
      userId: row.userId as string,
      displayName: (row.displayName as string | null) ?? 'Неизвестный',
      avatarUrl: (row.avatarUrl as string | null) ?? null,
    });

    const diary: AlmanacEntryDto[] = diaryRows.map((row) => ({
      id: row.id as string,
      kind: 'diary',
      body: row.body as string,
      createdAt: new Date(row.createdAt as string | Date).toISOString(),
      updatedAt: null,
      placement: null,
      dayIndex: null,
      author: author(row),
      canEdit: false,
      canDelete: canManage,
    }));

    const memories: AlmanacEntryDto[] = memoryRows.map((row) => ({
      id: row.id as string,
      kind: 'memory',
      body: row.body as string,
      createdAt: new Date(row.createdAt as string | Date).toISOString(),
      updatedAt: new Date(row.updatedAt as string | Date).toISOString(),
      placement: row.placement as AlmanacPlacement,
      dayIndex: Number(row.dayIndex ?? 0) || null,
      author: author(row),
      // У воспоминания фото есть всегда — пустым списком, если их нет.
      photos: photosByEntry.get(row.id as string) ?? [],
      canEdit: row.userId === viewerId,
      canDelete: canManage,
    }));

    return [...diary, ...memories];
  }
}
