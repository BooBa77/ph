import { ApiProperty } from '@nestjs/swagger';

import type { Trip } from '../entities/trip.entity';

/**
 * Автор предложения обложки (12.12.2026).
 *
 * Показываем имя и аватарку: участник должен видеть, чьё это фото, прежде
 * чем автор похода выберет одно.
 */
export class CoverProposalAuthorDto {
  @ApiProperty({ description: 'Id автора предложения' })
  userId: string;

  @ApiProperty({ description: 'Имя автора' })
  displayName: string;

  @ApiProperty({ description: 'Аватарка автора', nullable: true })
  avatarUrl: string | null;
}

/** Одно предложение обложки. */
export class CoverProposalDto {
  @ApiProperty({ description: 'UUID предложения, выданный устройством' })
  id: string;

  @ApiProperty({ description: 'Публичный URL файла' })
  url: string;

  @ApiProperty({ description: 'Кто предложил', type: () => CoverProposalAuthorDto })
  author: CoverProposalAuthorDto;

  @ApiProperty({
    description: 'Когда предложение стало обложкой; null — ещё не выбрано',
    nullable: true,
  })
  chosenAt: string | null;

  @ApiProperty({ description: 'Смотрящий может убрать своё предложение' })
  canDelete: boolean;
}

/**
 * Секция «Фото похода»: итоговая обложка, права смотрящего и предложения.
 *
 * Гостю предложения не отдаются вовсе: он видит только итоговую
 * `trips.photo_url` (§1.7 решения 12.12.2026). Поэтому `proposals` —
 * пустой список, а не отсутствующее поле: фронт не гадает.
 */
export class TripCoverDto {
  @ApiProperty({ description: 'Итоговая обложка похода или null', nullable: true })
  photoUrl: string | null;

  @ApiProperty({ description: 'Смотрящий может предложить фото' })
  canPropose: boolean;

  @ApiProperty({ description: 'Смотрящий — автор похода и выбирает обложку' })
  canChoose: boolean;

  @ApiProperty({
    description: 'Предложения обложки; гостю — пустой список',
    type: () => [CoverProposalDto],
  })
  proposals: CoverProposalDto[];

  static from(
    trip: Trip,
    proposals: CoverProposalDto[],
    rights: { canPropose: boolean; canChoose: boolean },
  ): TripCoverDto {
    return {
      photoUrl: trip.photoUrl ?? null,
      canPropose: rights.canPropose,
      canChoose: rights.canChoose,
      proposals,
    };
  }
}
