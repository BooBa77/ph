import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiConsumes,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { MAX_UPLOAD_BYTES } from '../config/uploads.config';
import { GeoMessageInputDto } from './dto/geo-message.dto';
import { GeoTrackInputDto } from './dto/geo-track.dto';
import { GeoQueryDto } from './dto/geo-query.dto';
import { GeoService } from './geo.service';
import type {
  GeoFeatureCollectionDto,
  GeoFeatureDto,
  GeoMessageDto,
  GeoTypeDto,
} from './geo.types';

const TRACK_FILES_INTERCEPTOR = FileFieldsInterceptor(
  [
    { name: 'file', maxCount: 1 },
    { name: 'photos', maxCount: 10 },
  ],
  { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES } },
);

/**
 * «Треки и маршруты» — чтение гео-слоя и приёмка треков (15.12.2026).
 *
 * Публичное чтение — справочник типов, GeoJSON по bbox окна и один GPX.
 * Трек может создать любой авторизованный человек и до утверждения правит
 * свой трек; топограф (группа `topographers`) утверждает его, отклоняет на
 * проверке или запрашивает удаление утверждённого трека. Чат трека — простой
 * текстовый, под карточкой. Всё под общим JWT-guard, как и страница `/tracks`.
 */
@ApiTags('geo')
@Controller('geo')
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Get('types')
  @ApiOperation({ summary: 'Типы гео-объектов' })
  @ApiOkResponse({ description: 'Список типов в порядке показа' })
  async getTypes(): Promise<{ types: GeoTypeDto[] }> {
    return { types: await this.geo.listTypes() };
  }

  @Get('objects')
  @ApiOperation({ summary: 'Гео-объекты окна карты (GeoJSON)' })
  @ApiOkResponse({ description: 'GeoJSON FeatureCollection' })
  async getObjects(
    @Query() query: GeoQueryDto,
  ): Promise<GeoFeatureCollectionDto> {
    return this.geo.listObjects(query);
  }

  @Get('objects/:id')
  @ApiOperation({ summary: 'Один гео-объект по id' })
  @ApiOkResponse({ description: 'GeoJSON Feature' })
  async getObject(@Param('id') id: string): Promise<GeoFeatureDto> {
    return this.geo.getObject(id);
  }

  @Get('export.gpx')
  @Header('Content-Type', 'application/gpx+xml; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="peakhunter-geo-objects.gpx"',
  )
  @ApiOperation({ summary: 'GPX объектов окна карты и фильтров' })
  @ApiOkResponse({ description: 'Файл GPX' })
  async exportGpx(@Query() query: GeoQueryDto): Promise<string> {
    return this.geo.exportGpx(query);
  }

  @Post('tracks')
  @UseInterceptors(TRACK_FILES_INTERCEPTOR)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Опубликовать трек (любой участник)' })
  @ApiOkResponse({ description: 'Созданный трек' })
  async createTrack(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: GeoTrackInputDto,
    @UploadedFiles()
    files: { file?: Express.Multer.File[]; photos?: Express.Multer.File[] },
  ): Promise<GeoFeatureDto> {
    return this.geo.createTrack(authUser.id, dto, files ?? {});
  }

  @Patch('tracks/:id')
  @UseInterceptors(TRACK_FILES_INTERCEPTOR)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Править свой трек до утверждения (автор)' })
  @ApiOkResponse({ description: 'Обновлённый трек' })
  async updateTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: GeoTrackInputDto,
    @UploadedFiles()
    files: { file?: Express.Multer.File[]; photos?: Express.Multer.File[] },
  ): Promise<GeoFeatureDto> {
    return this.geo.updateTrack(authUser.id, id, dto, files ?? {});
  }

  @Post('tracks/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Утвердить трек (назначенный топограф)' })
  @ApiOkResponse({ description: 'Трек утверждён' })
  async approveTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<GeoFeatureDto> {
    return this.geo.approveTrack(authUser.id, id);
  }

  @Post('tracks/:id/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отклонить трек на проверке (топограф)' })
  @ApiNoContentResponse({ description: 'Трек удалён' })
  async rejectTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.rejectTrack(authUser.id, id);
  }

  @Post('tracks/:id/delete-request')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Запросить удаление утверждённого трека (топограф)',
  })
  @ApiNoContentResponse({ description: 'Запрос отправлен' })
  async requestDeletion(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.requestDeletion(authUser.id, id);
  }

  @Post('tracks/:id/delete-request/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Подтвердить удаление трека (утвердивший топограф)',
  })
  @ApiNoContentResponse({ description: 'Трек удалён' })
  async approveDeletion(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.approveDeletion(authUser.id, id);
  }

  @Post('tracks/:id/delete-request/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отклонить запрос удаления (утвердивший топограф)' })
  @ApiNoContentResponse({ description: 'Запрос отклонён' })
  async declineDeletion(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.declineDeletion(authUser.id, id);
  }

  @Get('objects/:id/messages')
  @ApiOperation({ summary: 'Чат трека: сообщения от новых к старым' })
  @ApiOkResponse({ description: 'Список сообщений' })
  async listMessages(
    @Param('id') id: string,
  ): Promise<{ messages: GeoMessageDto[] }> {
    return { messages: await this.geo.listMessages(id) };
  }

  @Post('objects/:id/messages')
  @ApiOperation({ summary: 'Добавить сообщение в чат трека' })
  @ApiOkResponse({ description: 'Созданное сообщение' })
  async addMessage(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: GeoMessageInputDto,
  ): Promise<GeoMessageDto> {
    return this.geo.addMessage(authUser.id, id, dto);
  }
}
