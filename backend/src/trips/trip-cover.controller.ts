import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { memoryStorage } from 'multer';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { MAX_UPLOAD_BYTES } from '../config/uploads.config';
import { CreateCoverProposalDto } from './dto/create-cover-proposal.dto';
import { TripCoverDto } from './dto/trip-cover.dto';
import { TripCoverService } from './trip-cover.service';

/**
 * Предложения обложки похода (12.12.2026).
 *
 * Три ручки:
 *
 * - `POST /trips/:id/cover-proposals` (multipart `file` и необязательный
 *   `id`) — любой участник, кроме отказавшегося и приглашённого гостя.
 *   Повтор с тем же `id` идемпотентен;
 * - `DELETE /trips/:id/cover-proposals/:id` — своё (204, повтор тоже 204),
 *   чужое — 403;
 * - `POST /trips/:id/cover-proposals/:id/choose` — только автор похода:
 *   `trips.photo_url` получает URL предложения, остальные предложения
 *   удаляются в той же транзакции.
 *
 * Ответ загрузки и выбора — вся секция «Фото похода»: обложка, права
 * и список предложений. Клиенту не нужно собирать состояние из двух
 * источников, а SSE-кадр сообщает остальным, что секцию пора перечитать.
 */
const coverUploadOptions = {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
};

/** Описание multipart-тела: файл и необязательный клиентский id. */
const coverBody = {
  schema: {
    type: 'object',
    properties: {
      file: { type: 'string', format: 'binary' },
      id: { type: 'string', format: 'uuid' },
    },
    required: ['file'],
  },
};

@ApiTags('trip-cover')
@Controller('trips')
export class TripCoverController {
  constructor(private readonly cover: TripCoverService) {}

  @Post(':id/cover-proposals')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Предложить фото обложки похода' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(coverBody)
  @ApiOkResponse({ type: TripCoverDto })
  @UseInterceptors(FileInterceptor('file', coverUploadOptions))
  async createProposal(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateCoverProposalDto,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<TripCoverDto> {
    return this.cover.propose(authUser.id, id, dto.id ?? randomUUID(), file);
  }

  @Delete(':id/cover-proposals/:proposalId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать своё предложение обложки' })
  @ApiNoContentResponse({ description: 'Предложение убрано' })
  async removeProposal(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
  ): Promise<void> {
    return this.cover.remove(authUser.id, id, proposalId);
  }

  /**
   * Оставить текущую обложку, убрав предложения на замену (12.12.2026).
   *
   * Кнопка «Оставить выбранное» появляется у автора похода, когда обложка
   * уже стоит и участники принесли новые фото. Путь отдельный, а не
   * `choose`: выбранное предложение в список не отдаётся, и повторно
   * «выбрать» его с экрана нельзя.
   */
  @Post(':id/cover-proposals/keep')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Оставить выбранную обложку, убрав предложения' })
  @ApiOkResponse({ type: TripCoverDto })
  async keepChosen(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripCoverDto> {
    return this.cover.keepChosen(authUser.id, id);
  }

  @Post(':id/cover-proposals/:proposalId/choose')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Выбрать обложку похода (только автор похода)' })
  @ApiOkResponse({ type: TripCoverDto })
  async chooseProposal(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
  ): Promise<TripCoverDto> {
    return this.cover.choose(authUser.id, id, proposalId);
  }
}
