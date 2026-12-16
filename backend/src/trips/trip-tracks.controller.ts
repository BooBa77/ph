import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { MAX_UPLOAD_BYTES } from '../config/uploads.config';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import {
  CreateTripTrackDto,
  TripTracksDto,
  UpdateTripTrackDto,
} from './dto/trip-tracks.dto';
import { TripTracksService } from './trip-tracks.service';

/**
 * «Треки похода» — секция «Гостевой» (12.12.2026).
 *
 * Пять ручек, и каждая отвечает секцией целиком (`TripTracksDto`):
 * права смотрящего, карта и список треков. Клиенту не нужно собирать
 * состояние из двух источников, а SSE-кадр говорит остальным, что секцию
 * пора перечитать.
 *
 * - `GET /trips/:id/tracks` — видимые треки: гостю только одобренные,
 *   участнику ещё и свои до решения;
 * - `POST /trips/:id/tracks` — добавить: любой участник, кроме
 *   отказавшегося и приглашённого гостя;
 * - `PATCH /trips/:id/tracks/:trackId` — описание и способ перемещения:
 *   только автор похода;
 * - `POST /trips/:id/tracks/:trackId/approve` — оставить: только автор
 *   похода, повтор идемпотентен;
 * - `DELETE /trips/:id/tracks/:trackId` — удалить: только автор похода,
 *   `204` и на повтор.
 */
@ApiTags('trip-tracks')
@Controller('trips')
export class TripTracksController {
  constructor(private readonly tracks: TripTracksService) {}

  @Get(':id/tracks')
  @ApiOperation({ summary: 'Треки похода, видимые смотрящему' })
  @ApiOkResponse({ type: TripTracksDto })
  async getTracks(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripTracksDto> {
    return this.tracks.getTracks(authUser.id, id);
  }

  @Post(':id/tracks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Добавить трек похода (любой участник)' })
  @ApiOkResponse({ type: TripTracksDto })
  async addTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateTripTrackDto,
  ): Promise<TripTracksDto> {
    return this.tracks.addTrack(authUser.id, id, dto);
  }

  /**
   * Добавить трек файлом GPX (12.12.2026).
   *
   * Второй способ рядом со ссылкой: человек приносит `.gpx`, мы разбираем
   * точки и сохраняем свой файл. Поле `name` приходит вместе с файлом
   * (multipart), поэтому DTO-класса нет — проверка в сервисе.
   */
  @Post(':id/tracks/gpx')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  @ApiOperation({ summary: 'Добавить трек файлом GPX (любой участник)' })
  @ApiOkResponse({ type: TripTracksDto })
  async addGpxTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { name?: string },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<TripTracksDto> {
    if (!file || file.size === 0) {
      throw new BadRequestException('Приложите GPX/KML-файл');
    }

    return this.tracks.addGpxTrack(
      authUser.id,
      id,
      body.name ?? '',
      file.buffer,
    );
  }

  @Patch(':id/tracks/:trackId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Описание и способ перемещения трека (только автор похода)',
  })
  @ApiOkResponse({ type: TripTracksDto })
  async updateTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
    @Body() dto: UpdateTripTrackDto,
  ): Promise<TripTracksDto> {
    return this.tracks.updateTrack(authUser.id, id, trackId, dto);
  }

  @Post(':id/tracks/:trackId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Оставить трек (только автор похода)' })
  @ApiOkResponse({ type: TripTracksDto })
  async approveTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
  ): Promise<TripTracksDto> {
    return this.tracks.approve(authUser.id, id, trackId);
  }

  @Delete(':id/tracks/:trackId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить трек (только автор похода)' })
  @ApiNoContentResponse({ description: 'Трек удалён или его уже нет' })
  async removeTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
  ): Promise<void> {
    return this.tracks.remove(authUser.id, id, trackId);
  }

  /**
   * Скачать GPX трека (12.12.2026).
   *
   * Заказчик: «через файл надёжнее — храним трек у себя». Файл отдаём из
   * нашего хранилища, он же служит источником геометрии для карты. Имя
   * файла латиницей, настоящее имя трека подставит клиент.
   */
  @Get(':id/tracks/:trackId/gpx')
  @ApiOperation({ summary: 'Скачать сохранённый GPX трека' })
  async downloadGpx(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.tracks.readGpx(
      authUser.id,
      id,
      trackId,
    );

    return new StreamableFile(buffer, {
      type: 'application/gpx+xml; charset=utf-8',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
