import {
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Put,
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
import { memoryStorage } from 'multer';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { MAX_UPLOAD_BYTES } from '../config/uploads.config';
import { AlmanacPhotoDto } from './dto/almanac-photo.dto';
import { DiaryPhotoDto } from './dto/diary-photo.dto';
import { TripResponseDto } from './dto/trip-response.dto';
import { TripPhotosService } from './trip-photos.service';

/**
 * Фотографии похода и дневника (06.12.2026, переработано 07.12.2026).
 *
 * Четыре ручки, все — multipart с полем `file`:
 *
 * - `PUT /trips/:id/photo` — поставить/заменить фото похода (только автор);
 * - `DELETE /trips/:id/photo` — убрать (только автор);
 * - `PUT /trips/:id/diary/:entryId/photos/:photoId` — загрузить фото
 *   дневника (только участник, `photoId` — UUID с устройства);
 * - `DELETE /trips/:id/diary/photos/:photoId` — убрать своё фото.
 *
 * `entryId` в загрузке — **не факт существования записи, а адрес файла**:
 * фото вставляется в текст новой записи до её сохранения, и id записи
 * устройство выдаёт заранее. К записи фото привязывается при сохранении
 * текста (`sync`), а не здесь.
 *
 * `limits.fileSize` — первый рубеж: multer обрывает приём и не держит
 * в памяти произвольный объём. То же ограничение повторно проверяет
 * сервис — там, где о нём пишут понятное сообщение.
 *
 * Ответы: загрузка фото похода отдаёт `TripResponseDto` (фронт сразу
 * обновляет карточку), фото дневника — строку `{ id, url }`, удаления — 204.
 */
const photoUploadOptions = {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
};

/** Описание multipart-тела для Swagger: одно поле `file`. */
const photoBody = {
  schema: {
    type: 'object',
    properties: { file: { type: 'string', format: 'binary' } },
    required: ['file'],
  },
};

@ApiTags('trip-photos')
@Controller('trips')
export class TripPhotosController {
  constructor(private readonly photos: TripPhotosService) {}

  @Put(':id/photo')
  @ApiOperation({ summary: 'Поставить или заменить фото похода' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(photoBody)
  @ApiOkResponse({ type: TripResponseDto })
  @UseInterceptors(FileInterceptor('file', photoUploadOptions))
  async uploadTripPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<TripResponseDto> {
    return this.photos.setTripPhoto(authUser.id, id, file);
  }

  @Delete(':id/photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать фото похода' })
  @ApiNoContentResponse({ description: 'Фото похода убрано' })
  async removeTripPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.photos.removeTripPhoto(authUser.id, id);
  }

  @Put(':id/diary/:entryId/photos/:photoId')
  @ApiOperation({ summary: 'Загрузить фото дневника' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(photoBody)
  @ApiOkResponse({ type: DiaryPhotoDto })
  @UseInterceptors(FileInterceptor('file', photoUploadOptions))
  async uploadDiaryPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<DiaryPhotoDto> {
    return this.photos.uploadDiaryPhoto(
      authUser.id,
      id,
      entryId,
      photoId,
      file,
    );
  }

  @Delete(':id/diary/photos/:photoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать своё фото дневника' })
  @ApiNoContentResponse({ description: 'Фото убрано' })
  async removeDiaryPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ): Promise<void> {
    return this.photos.removeDiaryPhoto(authUser.id, id, photoId);
  }

  /**
   * Фото воспоминания Альманаха (12.12.2026).
   *
   * `entryId` здесь — **id воспоминания** (`trip_almanac_entries`), а не
   * записи дневника: файл лежит по адресу
   * `/photos/almanac/<tripId>/<entryId>/<photoId>.webp`. Повтор с тем же
   * `photoId` идемпотентен, позицию сервер выдаёт первым свободным слотом.
   */
  @Put(':id/almanac/entries/:entryId/photos/:photoId')
  @ApiOperation({ summary: 'Загрузить фото воспоминания Альманаха' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(photoBody)
  @ApiOkResponse({ type: AlmanacPhotoDto })
  @UseInterceptors(FileInterceptor('file', photoUploadOptions))
  async uploadAlmanacPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<AlmanacPhotoDto> {
    return this.photos.uploadAlmanacPhoto(
      authUser.id,
      id,
      entryId,
      photoId,
      file,
    );
  }

  @Delete(':id/almanac/photos/:photoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать своё фото воспоминания' })
  @ApiNoContentResponse({ description: 'Фото убрано' })
  async removeAlmanacPhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ): Promise<void> {
    return this.photos.removeAlmanacPhoto(authUser.id, id, photoId);
  }
}
