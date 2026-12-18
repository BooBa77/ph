import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { PhotoService } from '../storage/photo.service';
import {
  CoverProposalDto,
  TripCoverDto,
} from './dto/trip-cover.dto';
import { TripCoverProposal } from './entities/trip-cover-proposal.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import { returningRows } from './query-rows';
import { MAX_TRIP_PHOTOS, PHOTO_LIMIT_MESSAGE } from './trip-photos.types';
import { TripEventsService } from './trip-events.service';
import type { Trip } from './entities/trip.entity';
import { TripsService } from './trips.service';

/**
 * Предложения обложки похода (12.12.2026).
 *
 * Владелец: обложку `trips.photo_url` больше не обязательно ставить самому —
 * **любой участник** (кроме отказавшегося и приглашённого гостя) предлагает
 * фото, а **автор похода** выбирает одно кнопкой «Это обложка похода».
 * Предложения временные: выбор оставляет победителя, остальные строки и
 * файлы уходят.
 *
 * Счётчик лимита у предложений **свой**: они не тратят «10 изображений
 * на человека на поход» (дневник + воспоминания), потому что автор всё
 * равно оставит одну. Предел тот же — 10 на человека на поход.
 *
 * Старые ручки `PUT/DELETE /trips/:id/photo` остаются: автор может
 * поставить обложку напрямую, и это не ломает предложения.
 */
@Injectable()
export class TripCoverService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly trips: TripsService,
    private readonly photoService: PhotoService,
    private readonly events: TripEventsService,
  ) {}

  /** Секция «Фото похода» для смотрящего: обложка, права и предложения. */
  async getCover(userId: string, tripId: number): Promise<TripCoverDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    this.assertCompleted(trip);

    return this.build(userId, trip);
  }

  /**
   * Предложить фото.
   *
   * `id` — UUID с устройства: повтор с тем же id возвращает ту же строку
   * и не пишет файл второй раз. Если id не пришёл (старый клиент), сервер
   * выдаёт свой — идемпотентности в этом случае нет, но и дубля по одному
   * запросу тоже.
   */
  async propose(
    userId: string,
    tripId: number,
    proposalId: string,
    file: Express.Multer.File | undefined,
  ): Promise<TripCoverDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    this.assertCompleted(trip);

    await this.assertCanPropose(trip, userId);

    const existing = await this.dataSource.manager.findOne(TripCoverProposal, {
      where: { id: proposalId, tripId: trip.id },
    });
    if (existing) {
      if (existing.userId !== userId) {
        throw new ForbiddenException('Это предложение добавил другой участник');
      }

      return this.build(userId, trip);
    }

    const used = await this.countProposals(trip.id, userId);
    if (used >= MAX_TRIP_PHOTOS) {
      throw new BadRequestException(PHOTO_LIMIT_MESSAGE);
    }

    const processed = await this.photoService.processFile(file);
    const saved = await this.photoService.saveProcessed(processed, {
      id: proposalId,
      uploadedBy: userId,
    });

    try {
      const inserted = returningRows<{ id: string }>(
        await this.dataSource.query(
          `INSERT INTO trip_cover_proposals (id, trip_id, user_id, photo_id)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [proposalId, trip.id, userId, saved.id],
        ),
      );

      if (inserted[0]) {
        // Раздел «Фото похода» у других участников перечитывается без
        // перезагрузки; обложка пока не менялась, поэтому только `photos`.
        this.events.emitPhotos(String(trip.id), userId);

        return this.build(userId, trip);
      }
    } catch (e) {
      await this.photoService.deleteByUrl(saved.url).catch(() => {});
      throw e;
    }

    // Гонка: пока обрабатывали файл, предложение с тем же id появилось.
    // Это та же фотография, поэтому файл не удаляем — им пользуется
    // победитель, а ответ строим по текущему состоянию.
    return this.build(userId, trip);
  }

  /**
   * Убрать своё предложение: 204 и на повтор, чужое — 403.
   *
   * Если предложение уже стало обложкой, файл **не удаляем**: на него
   * смотрит `trips.photo_url`, и обложка похода не должна превратиться
   * в битую картинку. Строка уходит из списка, итоговое фото остаётся.
   */
  async remove(
    userId: string,
    tripId: number,
    proposalId: string,
  ): Promise<void> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    this.assertCompleted(trip);

    const proposals = (await this.dataSource.query(
      `SELECT p.user_id AS "userId", ph.url
         FROM trip_cover_proposals p
         JOIN photos ph ON ph.id = p.photo_id
        WHERE p.id = $1 AND p.trip_id = $2`,
      [proposalId, trip.id],
    )) as Array<{ userId: string; url: string }>;
    const proposal = proposals[0];

    if (!proposal) return;

    if (proposal.userId !== userId) {
      throw new ForbiddenException(
        'Убрать можно только своё предложение обложки',
      );
    }

    await this.dataSource.query(
      `DELETE FROM trip_cover_proposals WHERE id = $1 AND trip_id = $2`,
      [proposalId, trip.id],
    );

    if (proposal.url !== trip.photoUrl) {
      await this.photoService.deleteByUrl(proposal.url).catch(() => {});
    }

    this.events.emitPhotos(String(trip.id), userId);
  }

  /**
   * Выбрать обложку — право автора похода.
   *
   * В одной транзакции: `trips.photo_url = url предложения`,
   * `chosen_at = now()`, остальные предложения удаляются. Файлы удаляются
   * **после коммита**: откат транзакции не должен оставить пользователя
   * без фотографий. Повторяемо: новое предложение — новая обложка тем же
   * путём.
   */
  async choose(
    userId: string,
    tripId: number,
    proposalId: string,
  ): Promise<TripCoverDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    this.assertCompleted(trip);

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException(
        'Обложку похода выбирает только автор похода',
      );
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const proposal = await this.findProposal(manager, trip.id, proposalId);
      if (!proposal) {
        throw new NotFoundException('Предложение обложки не найдено');
      }

      await manager.query(
        `UPDATE trip_cover_proposals
            SET chosen_at = now()
          WHERE id = $1 AND trip_id = $2`,
        [proposalId, trip.id],
      );

      await manager.query(
        `UPDATE trips
            SET photo_url = $1, updated_at = now()
          WHERE id = $2`,
        [proposal.url, trip.id],
      );

      const removed = returningRows<{ url: string }>(
        await manager.query(
          `WITH removed AS (
             DELETE FROM trip_cover_proposals
              WHERE trip_id = $1 AND id <> $2
             RETURNING photo_id
           )
           SELECT p.url
             FROM removed
             JOIN photos p ON p.id = removed.photo_id`,
          [trip.id, proposalId],
        ),
      );

      return {
        newUrl: proposal.url,
        previousUrl: trip.photoUrl,
        removedUrls: removed.map((row) => row.url),
      };
    });

    // Обложка сменилась — файлы, на которые больше никто не смотрит,
    // убираем после коммита. Новый файл не трогаем ни при каких условиях.
    const stale = new Set(
      [result.previousUrl, ...result.removedUrls].filter(
        (url): url is string => typeof url === 'string' && url !== result.newUrl,
      ),
    );
    for (const url of stale) {
      await this.photoService.deleteByUrl(url).catch(() => {});
    }

    // Предложения изменились и обложка тоже: вкладка перечитывает секцию,
    // а шапка и карточки — сам поход (`emitTrip`).
    this.events.emitPhotos(String(trip.id), userId);
    this.events.emitTrip(String(trip.id), userId);

    return this.getCover(userId, tripId);
  }

  /**
   * «Оставить выбранное» — очистить предложения, не меняя обложку
   * (решение заказчика 12.12.2026).
   *
   * Когда обложка уже стоит, а участники принесли новые фото, автор похода
   * может оставить текущую: предложения на замену становятся не нужны.
   * Удаляются все строки, кроме той, на которую смотрит `trips.photo_url`;
   * её файл — обложка, и он не трогается ни при каких условиях.
   *
   * Повтор идемпотентен: удалять больше нечего — ответ тот же.
   */
  async keepChosen(userId: string, tripId: number): Promise<TripCoverDto> {
    const trip = await this.trips.getVisibleTrip(userId, tripId);
    this.assertCompleted(trip);

    if (trip.organizerUserId !== userId) {
      throw new ForbiddenException(
        'Оставить обложку может только автор похода',
      );
    }

    if (!trip.photoUrl) {
      throw new BadRequestException('Обложка похода ещё не выбрана');
    }

    const removed = returningRows<{ url: string }>(
      await this.dataSource.query(
        `WITH removed AS (
           DELETE FROM trip_cover_proposals p
            USING photos ph
            WHERE p.trip_id = $1 AND p.photo_id = ph.id AND ph.url <> $2
           RETURNING p.photo_id
         )
         SELECT ph.url
           FROM removed
           JOIN photos ph ON ph.id = removed.photo_id`,
        [trip.id, trip.photoUrl],
      ),
    );

    // Предложения больше никто не увидит — их файлы уходят с диска.
    // Файл обложки в список удалённых не попадает: он выбран.
    for (const row of removed) {
      await this.photoService.deleteByUrl(row.url).catch(() => {});
    }

    this.events.emitPhotos(String(trip.id), userId);

    return this.getCover(userId, tripId);
  }

  // ─── private ───

  /**
   * Обложка и альманах живут только у завершённого похода (12.12.2026).
   *
   * Заказчик: «Отменённым походам альманахи, обложек и треков не нужны,
   * даже по кнопке». Поэтому не «поход закончился», а именно завершён:
   * у отменённого и ручка выбора, и предложения отвечают 409.
   */
  private assertCompleted(trip: Trip): void {
    if (trip.completedAt !== null) return;

    throw new ConflictException(
      trip.cancelledAt !== null
        ? 'Поход отменён: обложка и альманах в нём не ведутся'
        : 'Обложка доступна после завершения похода',
    );
  }

  /** Собрать ответ: предложения отдаются только своим, гостю — пусто. */
  private async build(userId: string, trip: Trip): Promise<TripCoverDto> {
    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    const canChoose = trip.organizerUserId === userId;
    const canPropose =
      canChoose ||
      (participant !== null &&
        participant.status !== 'declined' &&
        participant.status !== 'invited');

    const proposals =
      canPropose || canChoose
        ? (await this.loadProposals(trip.id, userId)).filter(
            // Выбранное фото — не предложение на замену (12.12.2026).
            // В секции остаются только новые варианты: обложка уже стоит
            // выше, и второй её же плиткой в списке заказчик не хочет.
            (proposal) => proposal.url !== trip.photoUrl,
          )
        : [];

    return TripCoverDto.from(trip, proposals, { canPropose, canChoose });
  }

  private async loadProposals(
    tripId: string,
    viewerId: string,
  ): Promise<CoverProposalDto[]> {
    const rows = (await this.dataSource.query(
      `SELECT p.id,
              ph.url,
              p.user_id     AS "userId",
              p.chosen_at   AS "chosenAt",
              u.display_name AS "displayName",
              u.avatar_url   AS "avatarUrl"
         FROM trip_cover_proposals p
         JOIN photos ph ON ph.id = p.photo_id
         JOIN users u ON u.id = p.user_id
        WHERE p.trip_id = $1
        ORDER BY p.chosen_at DESC NULLS LAST, p.created_at ASC, p.id ASC`,
      [tripId],
    )) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: row.id as string,
      url: row.url as string,
      author: {
        userId: row.userId as string,
        displayName: (row.displayName as string | null) ?? 'Неизвестный',
        avatarUrl: (row.avatarUrl as string | null) ?? null,
      },
      chosenAt:
        row.chosenAt === null
          ? null
          : new Date(row.chosenAt as string | Date).toISOString(),
      canDelete: row.userId === viewerId,
    }));
  }

  /** Участник, кроме отказавшегося и приглашённого гостя. */
  private async assertCanPropose(trip: Trip, userId: string): Promise<void> {
    if (trip.organizerUserId === userId) return;

    const participant = await this.dataSource.manager.findOne(TripParticipant, {
      where: { tripId: trip.id, userId },
    });

    if (
      !participant ||
      participant.status === 'declined' ||
      participant.status === 'invited'
    ) {
      throw new ForbiddenException(
        'Предложить обложку может участник похода, кроме приглашённого',
      );
    }
  }

  private async countProposals(
    tripId: string,
    userId: string,
  ): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT count(*)::text AS "count"
         FROM trip_cover_proposals
        WHERE trip_id = $1 AND user_id = $2`,
      [tripId, userId],
    )) as Array<{ count: string }>;

    return Number(rows[0]?.count ?? 0);
  }

  private async findProposal(
    manager: EntityManager,
    tripId: string,
    proposalId: string,
  ): Promise<{ id: string; url: string } | null> {
    const rows = (await manager.query(
      `SELECT p.id, ph.url
         FROM trip_cover_proposals p
         JOIN photos ph ON ph.id = p.photo_id
        WHERE p.id = $1 AND p.trip_id = $2
        FOR UPDATE OF p`,
      [proposalId, tripId],
    )) as Array<{ id: string; url: string }>;

    return rows[0] ?? null;
  }
}
