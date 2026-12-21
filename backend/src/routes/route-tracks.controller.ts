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
  ApiConsumes,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { MAX_UPLOAD_BYTES } from '../config/uploads.config';
import {
  CreateRouteTrackDto,
  RouteTracksDto,
  UpdateRouteTrackDto,
} from './dto/route-track.dto';
import { RouteTracksService } from './route-tracks.service';

/**
 * GPS-треки маршрута (21.12.2026).
 *
 * Секция возвращается целиком (`RouteTracksDto`): права смотрящего,
 * карта и список. Добавляет, правит и удаляет только автор маршрута;
 * смотреть и скачивать GPX может любой зарегистрированный — маршрут
 * публичен. Трек добавляется ссылкой nakarte или файлом GPX/KML/KMZ,
 * как в «Тропах» и треках похода.
 */
@ApiTags('route-tracks')
@Controller('routes')
export class RouteTracksController {
  constructor(private readonly tracks: RouteTracksService) {}

  @Get(':id/tracks')
  @ApiOperation({ summary: 'Треки маршрута: карта, список и права' })
  @ApiOkResponse({ type: RouteTracksDto })
  async getTracks(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<RouteTracksDto> {
    return this.tracks.getTracks(authUser.id, id);
  }

  @Post(':id/tracks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Добавить трек ссылкой nakarte (автор маршрута)' })
  @ApiOkResponse({ type: RouteTracksDto })
  async addTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateRouteTrackDto,
  ): Promise<RouteTracksDto> {
    return this.tracks.addTrack(authUser.id, id, dto);
  }

  /**
   * Добавить трек файлом GPX/KML/KMZ.
   *
   * Поле `name` и необязательный `movementType` приходят в multipart
   * вместе с файлом; проверка — в сервисе.
   */
  @Post(':id/tracks/gpx')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Добавить трек файлом GPX/KML/KMZ (автор маршрута)' })
  @ApiOkResponse({ type: RouteTracksDto })
  async addGpxTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { name?: string; movementType?: string },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<RouteTracksDto> {
    if (!file || file.size === 0) {
      throw new BadRequestException('Приложите GPX/KMZ-файл');
    }

    return this.tracks.addGpxTrack(
      authUser.id,
      id,
      body.name ?? '',
      body.movementType,
      file.buffer,
    );
  }

  @Patch(':id/tracks/:trackId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Изменить трек (только автор маршрута)' })
  @ApiOkResponse({ type: RouteTracksDto })
  async updateTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
    @Body() dto: UpdateRouteTrackDto,
  ): Promise<RouteTracksDto> {
    return this.tracks.updateTrack(authUser.id, id, trackId, dto);
  }

  @Delete(':id/tracks/:trackId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить трек (только автор маршрута)' })
  @ApiNoContentResponse({ description: 'Трек удалён или его уже нет' })
  async removeTrack(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
  ): Promise<void> {
    return this.tracks.remove(authUser.id, id, trackId);
  }

  /** Скачать сохранённый GPX трека — может любой зарегистрированный. */
  @Get(':id/tracks/:trackId/gpx')
  @ApiOperation({ summary: 'Скачать сохранённый GPX трека маршрута' })
  async downloadGpx(
    @Param('id', ParseIntPipe) id: number,
    @Param('trackId', ParseIntPipe) trackId: number,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.tracks.readGpx(id, trackId);

    return new StreamableFile(buffer, {
      type: 'application/gpx+xml; charset=utf-8',
      disposition: `attachment; filename="${fileName}"`,
    });
  }
}
