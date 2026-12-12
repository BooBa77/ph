import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TripCoverService } from './trip-cover.service';
import { TripCoverProposal } from './entities/trip-cover-proposal.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import type { DataSource } from 'typeorm';
import type { StorageService } from '../storage/storage.service';
import type { TripEventsService } from './trip-events.service';
import type { TripPhotosService } from './trip-photos.service';
import type { TripsService } from './trips.service';

/**
 * Предложения обложки похода (12.12.2026).
 *
 * Проверяем права (участник, приглашённый, отказавшийся, автор похода),
 * отдельный счётчик предложений, идемпотентность повтора и главное —
 * выбор обложки: `trips.photo_url`, удаление остальных предложений
 * и файлов после коммита.
 */
const TRIP_ID = '1674';
const AUTHOR = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const MEMBER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const OTHER = 'c4a1d1c2-3333-4333-8333-333333333333';
const PROPOSAL_ID = '4c1f3a84-4444-4444-8444-444444444444';
const NEW_URL = '/api/uploads/photos/covers/1674/new.webp';
const OLD_URL = '/api/uploads/photos/covers/1674/old.webp';

function file(): Express.Multer.File {
  return {
    buffer: Buffer.from('image'),
    mimetype: 'image/jpeg',
    size: 1024,
    originalname: 'photo.jpg',
  } as Express.Multer.File;
}

describe('TripCoverService', () => {
  let service: TripCoverService;
  let manager: {
    findOne: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  };
  let dataSource: {
    manager: typeof manager;
    query: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  };
  let trips: { getVisibleTrip: ReturnType<typeof vi.fn> };
  let storage: {
    saveCoverProposal: ReturnType<typeof vi.fn>;
    deletePhotoByUrl: ReturnType<typeof vi.fn>;
  };
  let events: {
    emitPhotos: ReturnType<typeof vi.fn>;
    emitTrip: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    manager = { findOne: vi.fn(), query: vi.fn() };
    dataSource = {
      manager,
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => unknown) => cb(manager)),
    };
    trips = {
      getVisibleTrip: vi.fn().mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: null,
      }),
    };
    storage = {
      saveCoverProposal: vi.fn().mockResolvedValue({
        url: NEW_URL,
        filePath: 'new.webp',
      }),
      deletePhotoByUrl: vi.fn().mockResolvedValue(true),
    };
    events = { emitPhotos: vi.fn(), emitTrip: vi.fn() };

    const photos = {
      processPhotoFile: vi.fn().mockResolvedValue(Buffer.from('webp')),
    } as unknown as TripPhotosService;

    service = new TripCoverService(
      dataSource as unknown as DataSource,
      trips as unknown as TripsService,
      photos,
      storage as unknown as StorageService,
      events as unknown as TripEventsService,
    );
  });

  /** Участник похода с нужным статусом. */
  function participant(status: string): void {
    manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === TripParticipant ? { status } : null,
    );
  }

  /** Ответы базы для сборки секции после мутации. */
  function proposals(rows: Array<Record<string, unknown>> = []): void {
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)')) return [{ count: '0' }];
      if (sql.includes('FROM trip_cover_proposals p')) return rows;
      return [];
    });
  }

  it('участник предлагает фото — событие photos', async () => {
    participant('going');
    proposals();

    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)')) return [{ count: '0' }];
      if (sql.includes('INSERT INTO trip_cover_proposals')) return [{ id: PROPOSAL_ID }];
      if (sql.includes('FROM trip_cover_proposals p')) {
        return [
          {
            id: PROPOSAL_ID,
            url: NEW_URL,
            userId: MEMBER,
            chosenAt: null,
            displayName: 'Михаил',
            avatarUrl: null,
          },
        ];
      }
      return [];
    });

    const cover = await service.propose(
      MEMBER,
      Number(TRIP_ID),
      PROPOSAL_ID,
      file(),
    );

    expect(storage.saveCoverProposal).toHaveBeenCalledWith(
      TRIP_ID,
      PROPOSAL_ID,
      expect.any(Buffer),
    );
    expect(cover.proposals).toHaveLength(1);
    expect(cover.proposals[0]?.canDelete).toBe(true);
    expect(events.emitPhotos).toHaveBeenCalledWith(TRIP_ID, MEMBER);
    expect(events.emitTrip).not.toHaveBeenCalled();
  });

  it('приглашённый и отказавшийся предложить не могут', async () => {
    participant('invited');

    await expect(
      service.propose(MEMBER, Number(TRIP_ID), PROPOSAL_ID, file()),
    ).rejects.toBeInstanceOf(ForbiddenException);

    participant('declined');

    await expect(
      service.propose(MEMBER, Number(TRIP_ID), PROPOSAL_ID, file()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.saveCoverProposal).not.toHaveBeenCalled();
  });

  it('одиннадцатое предложение — 400, файл не пишется', async () => {
    participant('going');
    dataSource.query.mockResolvedValue([{ count: '10' }]);

    await expect(
      service.propose(MEMBER, Number(TRIP_ID), PROPOSAL_ID, file()),
    ).rejects.toThrow('ограничение сервера 10 изображений на поход');
    expect(storage.saveCoverProposal).not.toHaveBeenCalled();
  });

  it('повтор с тем же id идемпотентен: файл и событие не повторяются', async () => {
    participant('going');
    proposals();
    manager.findOne.mockImplementation(async (entity: unknown) => {
      if (entity === TripParticipant) return { status: 'going' };
      if (entity === TripCoverProposal) {
        return { id: PROPOSAL_ID, url: NEW_URL, userId: MEMBER };
      }
      return null;
    });

    await service.propose(MEMBER, Number(TRIP_ID), PROPOSAL_ID, file());

    expect(storage.saveCoverProposal).not.toHaveBeenCalled();
    expect(events.emitPhotos).not.toHaveBeenCalled();
  });

  it('автор выбирает обложку: photo_url, чужие предложения и файлы', async () => {
    participant('going');
    proposals();

    manager.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return [{ id: PROPOSAL_ID, url: NEW_URL }];
      }
      if (sql.includes('DELETE FROM trip_cover_proposals')) {
        return [{ url: OLD_URL }];
      }
      return [];
    });

    trips.getVisibleTrip
      .mockResolvedValueOnce({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: OLD_URL,
      })
      .mockResolvedValue({
        id: TRIP_ID,
        organizerUserId: AUTHOR,
        photoUrl: NEW_URL,
      });

    const cover = await service.choose(
      AUTHOR,
      Number(TRIP_ID),
      PROPOSAL_ID,
    );

    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE trips'),
      [NEW_URL, TRIP_ID],
    );
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM trip_cover_proposals'),
      [TRIP_ID, PROPOSAL_ID],
    );
    // Старая обложка и файл удалённого предложения убраны после коммита,
    // новый файл не тронут.
    expect(storage.deletePhotoByUrl).toHaveBeenCalledWith(OLD_URL);
    expect(storage.deletePhotoByUrl).not.toHaveBeenCalledWith(NEW_URL);
    expect(events.emitPhotos).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    expect(events.emitTrip).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    expect(cover.photoUrl).toBe(NEW_URL);
  });

  it('соорганизатор выбрать обложку не может — 403', async () => {
    await expect(
      service.choose(MEMBER, Number(TRIP_ID), PROPOSAL_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('своё предложение убирается, чужое — 403', async () => {
    participant('going');
    proposals();
    manager.findOne.mockImplementation(async (entity: unknown) => {
      if (entity === TripParticipant) return { status: 'going' };
      if (entity === TripCoverProposal) {
        return { id: PROPOSAL_ID, url: NEW_URL, userId: MEMBER };
      }
      return null;
    });
    dataSource.query.mockResolvedValue([]);

    await service.remove(MEMBER, Number(TRIP_ID), PROPOSAL_ID);

    expect(storage.deletePhotoByUrl).toHaveBeenCalledWith(NEW_URL);
    expect(events.emitPhotos).toHaveBeenCalledWith(TRIP_ID, MEMBER);

    manager.findOne.mockImplementation(async (entity: unknown) => {
      if (entity === TripParticipant) return { status: 'going' };
      if (entity === TripCoverProposal) {
        return { id: PROPOSAL_ID, url: NEW_URL, userId: OTHER };
      }
      return null;
    });

    await expect(
      service.remove(MEMBER, Number(TRIP_ID), PROPOSAL_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('выбранное предложение убирается, но файл обложки остаётся', async () => {
    participant('going');
    proposals();
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: AUTHOR,
      photoUrl: NEW_URL,
    });
    manager.findOne.mockImplementation(async (entity: unknown) => {
      if (entity === TripParticipant) return { status: 'going' };
      if (entity === TripCoverProposal) {
        return { id: PROPOSAL_ID, url: NEW_URL, userId: MEMBER };
      }
      return null;
    });
    dataSource.query.mockResolvedValue([]);

    await service.remove(MEMBER, Number(TRIP_ID), PROPOSAL_ID);

    expect(storage.deletePhotoByUrl).not.toHaveBeenCalled();
  });

  it('гость видит только обложку: предложения пусты', async () => {
    manager.findOne.mockResolvedValue(null);
    dataSource.query.mockResolvedValue([]);

    const cover = await service.getCover(OTHER, Number(TRIP_ID));

    expect(cover.canPropose).toBe(false);
    expect(cover.canChoose).toBe(false);
    expect(cover.proposals).toEqual([]);
  });

  it('выбранное фото не дублируется в предложениях — только замены', async () => {
    participant('going');
    proposals([
      { id: PROPOSAL_ID, url: NEW_URL, userId: MEMBER, chosenAt: new Date(), displayName: 'Анна', avatarUrl: null },
      { id: 'other', url: OLD_URL, userId: OTHER, chosenAt: null, displayName: 'Борис', avatarUrl: null },
    ]);
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: AUTHOR,
      photoUrl: NEW_URL,
    });

    const cover = await service.getCover(AUTHOR, Number(TRIP_ID));

    expect(cover.photoUrl).toBe(NEW_URL);
    expect(cover.proposals).toHaveLength(1);
    expect(cover.proposals[0]?.url).toBe(OLD_URL);
  });

  it('«Оставить выбранное»: обложка та же, предложения и их файлы уходят', async () => {
    proposals();
    dataSource.query.mockImplementation(async (sql: string) => {
      if (sql.includes('DELETE FROM trip_cover_proposals')) {
        return [{ url: OLD_URL }];
      }
      if (sql.includes('FROM trip_cover_proposals p')) return [];
      return [];
    });
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: AUTHOR,
      photoUrl: NEW_URL,
    });

    const cover = await service.keepChosen(AUTHOR, Number(TRIP_ID));

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM trip_cover_proposals'),
      [TRIP_ID, NEW_URL],
    );
    expect(storage.deletePhotoByUrl).toHaveBeenCalledWith(OLD_URL);
    expect(storage.deletePhotoByUrl).not.toHaveBeenCalledWith(NEW_URL);
    expect(events.emitPhotos).toHaveBeenCalledWith(TRIP_ID, AUTHOR);
    expect(cover.photoUrl).toBe(NEW_URL);
    expect(cover.proposals).toEqual([]);
  });

  it('«Оставить выбранное» — только автор похода', async () => {
    trips.getVisibleTrip.mockResolvedValue({
      id: TRIP_ID,
      organizerUserId: AUTHOR,
      photoUrl: NEW_URL,
    });

    await expect(
      service.keepChosen(MEMBER, Number(TRIP_ID)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});
