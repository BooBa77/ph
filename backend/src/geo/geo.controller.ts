import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { GeoQueryDto } from './dto/geo-query.dto';
import { GeoService } from './geo.service';
import type {
  GeoFeatureCollectionDto,
  GeoTypeDto,
} from './geo.types';

/**
 * «Треки и маршруты» — чтение гео-слоя (15.12.2026).
 *
 * Три ручки, все под глобальным JWT-guard, как и страница `/tracks`
 * (`requiresAuth`): отдельной ролевой модели на демо не заводим.
 *
 * - `GET /api/geo/types` — справочник типов для фильтра;
 * - `GET /api/geo/objects?bbox=…&types=…` — GeoJSON видимого окна;
 * - `GET /api/geo/export.gpx?bbox=…&types=…` — один GPX тех же объектов.
 *
 * Создания, правки и рисования здесь нет: это демостенд.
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
}
