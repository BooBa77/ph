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
  Query,
  StreamableFile,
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

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import {
  GeoObjectDto,
  GeoObjectListDto,
  GeoObjectQueryDto,
} from './dto/geo-object.dto';
import {
  CreateObjectByResearcherDto,
  RefineObjectCoordinatesDto,
  UpdateObjectByAuthorDto,
} from './dto/object-submission.dto';
import { ObjectRelationsDto } from './dto/object-relations.dto';
import { ObjectVisitDto } from './dto/object-visit.dto';
import type {
  ObjectsImportPreview,
  ObjectsImportReport,
} from './objects-import.service';
import { ObjectsImportService } from './objects-import.service';
import { ObjectSubmissionsService } from './object-submissions.service';
import { ObjectsService } from './objects.service';

/**
 * Потолок книги обмена. 4213 строк — это ~600 КБ; пять мегабайт дают
 * десятикратный запас, а всё, что больше, — уже не справочник, а ошибка
 * выбора файла. Multer отдаёт 413, роут не читает такой буфер целиком.
 */
const IMPORT_FILE_LIMIT_BYTES = 5 * 1024 * 1024;

/**
 * Справочник географических объектов.
 *
 * Пользователь его читает. С 05.12.2026 к нему добавлены действия людей,
 * а не админки: картограф уточняет координаты ссылкой nakarte.me
 * (`POST :id/coordinates`), исследователь добавляет объект (`POST /objects`),
 * автор правит и удаляет свой (`PATCH`/`DELETE :id`). Остальное — админ:
 * книга XLSX (`export.xlsx` и `import/*`) или скрипты. Нужен фронтенду,
 * чтобы выбирать цель похода — без него форма создания похода не может
 * предложить ничего, кроме вписанного руками id.
 *
 * Роут защищён глобальным `JwtAuthGuard`, как и всё остальное: справочник
 * не тайна, но и не то, что нужно отдавать анонимам. Обмен книгами
 * дополнительно проверяет `isAdminUser`, а действия групп — членство
 * в `user_group_members` (как и прочие права, на бэкенде, а не в меню).
 */
@ApiTags('objects')
@Controller('objects')
export class ObjectsController {
  constructor(
    private readonly objectsService: ObjectsService,
    private readonly objectsImportService: ObjectsImportService,
    private readonly submissions: ObjectSubmissionsService,
  ) {}

  /** Поиск объектов по подстроке имени. Без `search` — первые по алфавиту. */
  @Get()
  @ApiOperation({ summary: 'Справочник географических объектов' })
  @ApiOkResponse({ type: GeoObjectListDto })
  async list(@Query() query: GeoObjectQueryDto): Promise<GeoObjectListDto> {
    return this.objectsService.list(query);
  }

  /**
   * Добавить объект исследователем (05.12.2026).
   *
   * Заказчик: Борис указывает тип, район и ссылку nakarte.me с одной точкой,
   * и объект появляется в справочнике. Имя — из поля или из подписи точки.
   * Право проверяет сервис по группе `researchers`; событие пишется в
   * `project_history` той же транзакцией.
   */
  @Post()
  @ApiOperation({ summary: 'Добавить объект по ссылке nakarte.me' })
  @ApiOkResponse({ type: GeoObjectDto })
  async createByResearcher(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateObjectByResearcherDto,
  ): Promise<GeoObjectDto> {
    return this.submissions.createObject(authUser.id, dto);
  }

  /**
   * Уточнить координаты картографом (05.12.2026).
   *
   * Поле появляется под картой только у группы `cartographers`; сервер
   * проверяет то же членство. Меняются только координаты, источник и
   * масштаб — имя, тип и родитель остаются как были.
   */
  @Post(':id/coordinates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Уточнить координаты объекта ссылкой nakarte.me' })
  @ApiOkResponse({ type: GeoObjectDto })
  async refineCoordinates(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RefineObjectCoordinatesDto,
  ): Promise<GeoObjectDto> {
    return this.submissions.refineCoordinates(authUser.id, String(id), dto);
  }

  /**
   * Правка своего объекта автором (05.12.2026).
   *
   * Заказчик: автор правит свой объект, даже не будучи картографом; чужой
   * картограф его объект не правит. Поэтому проверка здесь не групповая,
   * а по `objects.author_user_id`. У импортированного объекта автора нет —
   * ему отвечаем 403, его карточку не меняет никто.
   */
  @Patch(':id')
  @ApiOperation({ summary: 'Изменить свой объект' })
  @ApiOkResponse({ type: GeoObjectDto })
  async updateByAuthor(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateObjectByAuthorDto,
  ): Promise<GeoObjectDto> {
    return this.submissions.updateObject(authUser.id, String(id), dto);
  }

  /**
   * Удалить свой объект (05.12.2026).
   *
   * Только автор. Если на объект ссылаются дети, походы или маршруты,
   * сервис отвечает 409 и объясняет, что мешает, — молчаливое «нельзя»
   * человеку ничего не говорит.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить свой объект' })
  @ApiNoContentResponse({ description: 'Объект удалён' })
  async deleteByAuthor(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.submissions.deleteObject(authUser.id, String(id));
  }

  /**
   * Выгрузка справочника книгой XLSX (04.12.2026).
   *
   * Заказчик: объектов больше четырёх тысяч, править их по одному в вебе
   * неудобно — проще выгрузить книгу, поправить в Excel и загрузить
   * обратно. Файл собирается из базы здесь же, без скриптов: экран должен
   * работать и тогда, когда рядом нет разработчика с терминалом.
   *
   * Имя файла латиницей с датой: `objects-2026-12-04.xlsx`. Кириллица
   * в `Content-Disposition` требует RFC 5987 и ломается в старых клиентах.
   */
  @Get('export.xlsx')
  @ApiOperation({ summary: 'Скачать справочник объектов книгой XLSX' })
  async exportXlsx(
    @CurrentUser() authUser: AuthUser,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.objectsImportService.exportFile(
      authUser.id,
    );

    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  /**
   * Проверка загруженной книги: план без записи.
   *
   * Ответ — итоги по файлу и только строки, которые что-то меняют или
   * содержат ошибку. «Без изменений» и «пропущено» остаются в `totals`:
   * админу не нужны четыре тысячи строк, где ничего не поменялось.
   */
  @Post('import/preview')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: IMPORT_FILE_LIMIT_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Книга обмена объектами',
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Проверить книгу обмена объектами без записи' })
  async previewImport(
    @CurrentUser() authUser: AuthUser,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ObjectsImportPreview> {
    return this.objectsImportService.preview(
      authUser.id,
      this.requireImportFile(file),
    );
  }

  /**
   * Запись книги в справочник.
   *
   * Тот же файл, что у превью: план считается заново по свежему состоянию
   * базы, а строки с ошибками пропускаются и попадают в отчёт. Удаления
   * нет — снять объект можно только вручную и отдельным решением.
   */
  @Post('import/apply')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: IMPORT_FILE_LIMIT_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Книга обмена объектами',
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Применить книгу обмена к справочнику' })
  async applyImport(
    @CurrentUser() authUser: AuthUser,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ObjectsImportReport> {
    return this.objectsImportService.apply(
      authUser.id,
      this.requireImportFile(file),
    );
  }

  /** Файл обязателен: без него это не «пустой импорт», а ошибка запроса. */
  private requireImportFile(file?: Express.Multer.File): Buffer {
    if (!file || file.buffer.length === 0) {
      throw new BadRequestException('Файл не загружен');
    }

    return file.buffer;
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

  /**
   * Отметить «я здесь был» (04.12.2026).
   *
   * Доступна только для точечных типов и только пока человек не был здесь
   * походом: если поход есть, сервис удаляет ручную строку и отвечает 409.
   * Дата необязательна — пустая означает «не помню».
   *
   * `POST`, а не `PUT`: команда «я был» идемпотентна по результату (одна
   * строка на пару «человек + объект»), но читается как действие.
   */
  @Post(':id/visit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отметить «я здесь был»' })
  async visit(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ObjectVisitDto,
  ): Promise<{ ok: true }> {
    await this.objectsService.visit(String(id), authUser.id, dto);
    return { ok: true };
  }

  /** Снять свою ручную отметку — крестик у имени в «Бывалых туристах». */
  @Delete(':id/visit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Снять ручную отметку «я здесь был»' })
  async cancelVisit(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ ok: true }> {
    await this.objectsService.cancelVisit(String(id), authUser.id);
    return { ok: true };
  }
}
