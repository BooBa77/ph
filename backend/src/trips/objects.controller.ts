import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { GeoObjectListDto, GeoObjectQueryDto } from './dto/geo-object.dto';
import { ObjectRelationsDto } from './dto/object-relations.dto';
import { ObjectsService } from './objects.service';

/**
 * Справочник географических объектов.
 *
 * Только чтение: справочник наполняет админ скриптом, пользователь его
 * не создаёт и не правит. Нужен фронтенду, чтобы выбирать цель похода —
 * без него форма создания похода не может предложить ничего, кроме
 * вписанного руками id.
 *
 * Роут защищён глобальным `JwtAuthGuard`, как и всё остальное: справочник
 * не тайна, но и не то, что нужно отдавать анонимам.
 */
@ApiTags('objects')
@Controller('objects')
export class ObjectsController {
  constructor(private readonly objectsService: ObjectsService) {}

  /** Поиск объектов по подстроке имени. Без `search` — первые по алфавиту. */
  @Get()
  @ApiOperation({ summary: 'Справочник географических объектов' })
  @ApiOkResponse({ type: GeoObjectListDto })
  async list(@Query() query: GeoObjectQueryDto): Promise<GeoObjectListDto> {
    return this.objectsService.list(query);
  }

  /**
   * Дочерние объекты: что лежит внутри района, хребта или другого родителя.
   *
   * Отдельная ручка, а не `?parentId=`: ответ у района бывает на сотни
   * объектов, и в общем списке он бы мешал поиску. Сортировка — по типу
   * и имени, чтобы карточка группировала детей предсказуемо.
   */
  @Get(':id/children')
  @ApiOperation({ summary: 'Дочерние объекты справочника' })
  @ApiOkResponse({ type: GeoObjectListDto })
  async children(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<GeoObjectListDto> {
    return this.objectsService.children(String(id));
  }

  /**
   * Походы и люди вокруг объекта (03.12.2026).
   *
   * Смотрящий нужен, потому что оба списка подчиняются видимости похода:
   * приватный поход и его участники постороннему не показываются. Одним
   * ответом, а не двумя ручками: под карточкой это один блок с двумя
   * списками, и два состояния загрузки на одном экране не нужны.
   */
  @Get(':id/relations')
  @ApiOperation({ summary: 'Походы и люди вокруг объекта' })
  @ApiOkResponse({ type: ObjectRelationsDto })
  async relations(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ObjectRelationsDto> {
    return this.objectsService.relations(String(id), authUser.id);
  }
}
