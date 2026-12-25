import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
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
import { GeoObjectEditDto } from './dto/geo-object-edit.dto';
import { GeoRejectDto } from './dto/geo-reject.dto';
import { GeoTrackForkInputDto } from './dto/geo-track-fork.dto';
import { GeoTrackInputDto } from './dto/geo-track.dto';
import { GeoQueryDto } from './dto/geo-query.dto';
import { GeoEventsService } from './geo-events.service';
import { GeoService } from './geo.service';
import { streamSse } from '../trips/trip-events-stream';
import type {
  GeoFeatureCollectionDto,
  GeoFeatureDto,
  GeoMessageDto,
  GeoTrackForkDto,
  GeoTrackForkMapDto,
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
  constructor(
    private readonly geo: GeoService,
    private readonly geoEvents: GeoEventsService,
  ) {}

  /**
   * Запреты смотрящего: 38 дизлайков закрывают публикацию, чаты и
   * предложение фото (18.12.2026, шаг 6).
   */
  @Get('status')
  @ApiOperation({ summary: 'Ограничения смотрящего в гео-слое' })
  @ApiOkResponse({ description: 'Забанен ли автор и сколько дизлайков' })
  async getMyStatus(
    @CurrentUser() authUser: AuthUser,
  ): Promise<{ banned: boolean; dislikes: number }> {
    return this.geo.getMyStatus(authUser.id);
  }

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
    @CurrentUser() authUser: AuthUser,
    @Query() query: GeoQueryDto,
  ): Promise<GeoFeatureCollectionDto> {
    return this.geo.listObjects(authUser.id, query);
  }

  /**
   * Развилки треков в окне карты (25.12.2026).
   *
   * Отдельная ручка, потому что развилка — не гео-объект и в GeoJSON
   * объектов её нет. Видны все развилки окна, без фильтра по утверждению.
   */
  @Get('forks')
  @ApiOperation({ summary: 'Развилки треков окна карты' })
  @ApiOkResponse({ description: 'Список развилок с координатами и фото' })
  async getForks(
    @Query() query: GeoQueryDto,
  ): Promise<{ forks: GeoTrackForkMapDto[] }> {
    return { forks: await this.geo.listForks(query) };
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
  async exportGpx(
    @CurrentUser() authUser: AuthUser,
    @Query() query: GeoQueryDto,
  ): Promise<string> {
    return this.geo.exportGpx(authUser.id, query);
  }

  /** Один KML по окну и фильтрам; при `photos=1` фото точек встроены. */
  @Get('export.kml')
  @ApiOperation({ summary: 'KML объектов окна и фильтров' })
  @ApiOkResponse({ description: 'Файл KML' })
  async exportKml(
    @CurrentUser() authUser: AuthUser,
    @Query() query: GeoQueryDto,
    @Query('photos') photos: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const withPhotos = photos === '1' || photos === 'true';
    const body = await this.geo.exportKml(authUser.id, query, withPhotos);
    res.setHeader('Content-Type', 'application/vnd.google-earth.kml+xml; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="peakhunter-geo-objects.kml"',
    );
    res.send(body);
  }

  /**
   * Настоящий KMZ (18.12.2026): ZIP с `doc.kml` и фото точек отдельными
   * файлами. Интерфейс «Троп» скачивает именно его; `export.kml` остался
   * для совместимости и отдаёт KML с data-URI.
   */
  @Get('export.kmz')
  @ApiOperation({ summary: 'KMZ объектов окна и фильтров' })
  @ApiOkResponse({ description: 'Файл KMZ' })
  async exportKmz(
    @CurrentUser() authUser: AuthUser,
    @Query() query: GeoQueryDto,
    @Query('photos') photos: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const withPhotos = photos === '1' || photos === 'true';
    const body = await this.geo.exportKmz(authUser.id, query, withPhotos);
    res.setHeader('Content-Type', 'application/vnd.google-earth.kmz');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="peakhunter-geo-objects.kmz"',
    );
    res.send(body);
  }

  /**
   * Послойный экспорт одним ZIP (16.12.2026): файл на каждый непустой тип.
   * `format=gpx|kml|kmz`, `photos=1` — в KMZ файлы фото точек; `kmz` —
   * каждый файл типа настоящий KMZ.
   */
  @Get('export/layered')
  @ApiOperation({ summary: 'Послойный экспорт GPX/KMZ одним ZIP' })
  @ApiOkResponse({ description: 'ZIP с файлами по типам' })
  async exportLayered(
    @CurrentUser() authUser: AuthUser,
    @Query() query: GeoQueryDto,
    @Query('format') format: string | undefined,
    @Query('photos') photos: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const kind =
      format === 'kmz' ? 'kmz' : format === 'kml' ? 'kml' : 'gpx';
    const withPhotos = photos === '1' || photos === 'true';
    const result = await this.geo.exportLayered(
      authUser.id,
      query,
      kind,
      withPhotos,
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.send(result.data);
  }

  /** Осмотр KMZ до загрузки: имена и превью фото, есть ли линия. */
  @Post('kmz-inspect')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Посмотреть фото и геометрию KMZ' })
  @ApiOkResponse({ description: 'Фото KMZ и наличие линии' })
  async inspectKmz(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{
    photos: Array<{ name: string; preview: string }>;
    hasLine: boolean;
  }> {
    return this.geo.inspectKmz(file);
  }

  /** «Просит обратить внимание» из чата трека (любой авторизованный). */
  @Post('objects/:id/attention')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Уведомить топографов: просят обратить внимание' })
  @ApiOkResponse({ description: 'Сколько карточек отправлено' })
  async requestAttention(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<{ recipients: number }> {
    return this.geo.requestAttention(authUser.id, id);
  }

  @Post('points')
  @UseInterceptors(TRACK_FILES_INTERCEPTOR)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Опубликовать точку из KMZ/KML или nakarte' })
  @ApiOkResponse({ description: 'Созданная точка' })
  async createPoint(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: GeoTrackInputDto,
    @UploadedFiles()
    files: { file?: Express.Multer.File[]; photos?: Express.Multer.File[] },
  ): Promise<GeoFeatureDto> {
    return this.geo.createPoint(authUser.id, dto, files ?? {});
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

  @Post('tracks/:id/forks')
  @UseInterceptors(TRACK_FILES_INTERCEPTOR)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Создать служебную развилку на своём линейном треке',
  })
  @ApiOkResponse({ description: 'Созданная развилка' })
  async createFork(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: GeoTrackForkInputDto,
    @UploadedFiles()
    files: { file?: Express.Multer.File[]; photos?: Express.Multer.File[] },
  ): Promise<GeoTrackForkDto> {
    return this.geo.createFork(authUser.id, id, dto, files ?? {});
  }

  @Patch('tracks/:id')
  @UseInterceptors(TRACK_FILES_INTERCEPTOR)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Править свой трек или точку до утверждения (автор)' })
  @ApiOkResponse({ description: 'Обновлённый объект' })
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
    @Body() dto: GeoRejectDto,
  ): Promise<void> {
    return this.geo.rejectTrack(authUser.id, id, dto.verdict);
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
    summary: 'Подтвердить удаление объекта (назначенный топограф)',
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
  @ApiOperation({ summary: 'Отклонить запрос удаления (назначенный топограф)' })
  @ApiNoContentResponse({ description: 'Запрос отклонён' })
  async declineDeletion(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.declineDeletion(authUser.id, id);
  }

  /** Автор закрывает загадку: удаляется точка, чат, фото и уведомления. */
  /**
   * Автор удаляет свой ещё не утверждённый объект (линию или точку)
   * без согласования (18.12.2026).
   */
  @Delete('objects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить свой непринятый объект (автор)' })
  @ApiNoContentResponse({ description: 'Объект удалён' })
  async deleteOwnObject(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.deleteOwnObject(authUser.id, id);
  }

  /**
   * SSE-поток объекта: новые сообщения чата и присутствие смотрящих.
   *
   * Подключение засчитывается как «человек открыл объект»: топограф
   * снимает по нему карточки «просит обратить внимание» и предложений
   * фото, а на утверждённом объекте — ещё и <!>. Пока объект открыт у
   * топографа, <!> новых карточек не создаёт.
   */
  @Get('objects/:id/events')
  @ApiOperation({ summary: 'Поток чата гео-объекта (SSE)' })
  @ApiOkResponse({
    description:
      'text/event-stream: кадры `event: geo`, данные — JSON {kind, actorId, at, message}',
  })
  async streamObject(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.geo.enterObject(authUser.id, id);
    streamSse(
      { stream: (key) => this.geoEvents.stream(key) },
      `${id}:${authUser.id}`,
      'geo',
      request,
      response,
    );
  }

  @Post('objects/:id/riddle-solved')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Закрыть загадку (автор)' })
  @ApiNoContentResponse({ description: 'Загадка удалена' })
  async closeRiddle(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.closeRiddle(authUser.id, id);
  }

  /** Автор держит чат загадки открытым: карточка «разгадал» не нужна. */
  @Post('objects/:id/presence')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отметить, что чат объекта открыт' })
  @ApiOkResponse({ description: 'Присутствие отмечено' })
  async markChatPresence(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<{ active: boolean }> {
    return this.geo.markChatPresence(authUser.id, id);
  }

  @Delete('objects/:id/presence')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Снять отметку открытого чата объекта' })
  @ApiNoContentResponse({ description: 'Присутствие снято' })
  async clearChatPresence(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    return this.geo.clearChatPresence(authUser.id, id);
  }

  @Get('objects/:id/messages')
  @ApiOperation({ summary: 'Чат трека: сообщения от новых к старым' })
  @ApiOkResponse({ description: 'Список сообщений' })
  async listMessages(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
  ): Promise<{ messages: GeoMessageDto[] }> {
    return { messages: await this.geo.listMessages(id, authUser.id) };
  }

  /**
   * Топограф правит описание, тип и фото карточки без согласований
   * (18.12.2026, шаг 6). Геометрия не меняется.
   */
  @Patch('objects/:id')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Править описание, тип и фото (топограф)' })
  @ApiOkResponse({ description: 'Обновлённый объект' })
  async editObject(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: GeoObjectEditDto,
    @UploadedFile() photo: Express.Multer.File | undefined,
  ): Promise<GeoFeatureDto> {
    return this.geo.editObject(authUser.id, id, dto, photo);
  }

  /**
   * Предложить новое фото объекта (18.12.2026, шаг 6).
   *
   * Фото видит только топограф; в чат ложится сообщение «предложил новое
   * фото», уведомления топографам — по правилам активного комплекта.
   */
  @Post('objects/:id/photo-proposals')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Предложить новое фото объекта' })
  @ApiOkResponse({ description: 'Сообщение чата с предложением' })
  async proposePhoto(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @UploadedFile() photo: Express.Multer.File | undefined,
  ): Promise<GeoMessageDto> {
    return this.geo.proposePhoto(authUser.id, id, photo);
  }

  @Post('objects/:id/photo-proposals/:proposalId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Выбрать предложенное фото (топограф)' })
  @ApiOkResponse({ description: 'Фото объекта заменено' })
  async acceptPhotoProposal(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
  ): Promise<GeoFeatureDto> {
    return this.geo.acceptPhotoProposal(authUser.id, id, proposalId);
  }

  @Post('objects/:id/photo-proposals/:proposalId/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отклонить предложенное фото (топограф)' })
  @ApiNoContentResponse({ description: 'Предложение, сообщение и фото удалены' })
  async declinePhotoProposal(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
  ): Promise<void> {
    return this.geo.declinePhotoProposal(authUser.id, id, proposalId);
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
