import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { CreateTripDto } from './dto/create-trip.dto';
import { TripCacheStateDto } from './dto/trip-cache-state.dto';
import {
  EditTripMessageDto,
  MarkTripChatReadDto,
  SendTripMessageDto,
  TripChatListDto,
  TripMessageDto,
  TripMessageKindQueryDto,
  TripMessageListDto,
  TripMessageQueryDto,
} from './dto/message.dto';
import {
  AcceptRequestDto,
  ParticipantListDto,
  TripParticipantDto,
  UpdateMyStatusDto,
  UpdateParticipantDietDto,
  UpdateParticipantStatusDto,
  UpdatePresenceDto,
} from './dto/participant.dto';
import {
  CreateRequestDto,
  TripRequestDto,
  TripRequestListDto,
} from './dto/request.dto';
import { TripListQueryDto } from './dto/trip-list-query.dto';
import { TripListResponseDto } from './dto/trip-list-response.dto';
import { TripResponseDto } from './dto/trip-response.dto';
import { TripTypeListDto } from './dto/trip-type.dto';
import {
  GuestTripDto,
  RoleListDto,
  SetParticipantRolesDto,
  TripTabListDto,
} from './dto/trip-access.dto';
import { UpdateTripDto } from './dto/update-trip.dto';
import { TripsService } from './trips.service';
import { CreateVirtualUserDto } from '../users/dto/virtual-user.dto';

/**
 * Походы.
 *
 * Как и календарь, контроллер работает «от токена»: организатором
 * становится владелец токена, а не тот, кого назвали в теле запроса.
 * Все роуты закрыты глобальным `JwtAuthGuard`.
 *
 * Правка, отмена и работа с составом — только для организатора: это
 * проверяет сервис и отвечает 403 (для публичного похода скрывать нечего,
 * он и так виден). Приватный поход постороннему не виден вовсе — 404.
 */
@ApiTags('trips')
@Controller('trips')
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  /**
   * Создать поход. Организатор, его роль в справочнике, оба чата
   * (`trip_guest` и `trip_members`), варианты дат и индекс упоминаний
   * объектов появляются в одной транзакции — поход не может «частично
   * создаться».
   */
  @Post()
  @ApiOperation({ summary: 'Создать поход' })
  @ApiCreatedResponse({ type: TripResponseDto })
  async create(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: CreateTripDto,
  ): Promise<TripResponseDto> {
    return this.tripsService.create(authUser.id, dto);
  }

  /**
   * Лента походов с фильтрами.
   *
   * Приватные походы видны только участникам, отменённые в ленту
   * не попадают — и то и другое без возможности отключить параметром.
   */
  @Get()
  @ApiOperation({ summary: 'Список походов' })
  @ApiOkResponse({ type: TripListResponseDto })
  async list(
    @CurrentUser() authUser: AuthUser,
    @Query() query: TripListQueryDto,
  ): Promise<TripListResponseDto> {
    return this.tripsService.list(authUser.id, query);
  }

  /**
   * Типы похода: группа «Туризм» общего справочника активностей.
   *
   * Роут объявлен **до** `GET /:id` намеренно: Nest разбирает маршруты
   * в порядке объявления, и ниже `types` попал бы в `ParseIntPipe` как id
   * и вернул бы 400. Это же правило придётся помнить, добавляя сюда новые
   * «словарные» адреса.
   */
  @Get('types')
  @ApiOperation({ summary: 'Типы похода' })
  @ApiOkResponse({ type: TripTypeListDto })
  async listTypes(): Promise<TripTypeListDto> {
    return this.tripsService.listTypes();
  }

  /**
   * Справочник активных ролей — для назначения в составе.
   *
   * Как и `types`, объявлен **до** `GET /:id`: иначе «roles» попал бы
   * в `ParseIntPipe` и вернул бы 400.
   */
  @Get('roles')
  @ApiOperation({ summary: 'Роли участников похода' })
  @ApiOkResponse({ type: RoleListDto })
  async listRoles(): Promise<RoleListDto> {
    return this.tripsService.listRoles();
  }

  /**
   * Вкладки похода и права на правку.
   *
   * Видят вкладки все участники; `canEdit` отвечает на вопрос «кто ведёт».
   * Гостю (не участнику) отдаётся только гостевая вкладка.
   */
  @Get(':id/tabs')
  @ApiOperation({ summary: 'Вкладки похода' })
  @ApiOkResponse({ type: TripTabListDto })
  async listTabs(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripTabListDto> {
    return this.tripsService.listTabs(authUser.id, id);
  }

  /**
   * Поход глазами гостя: урезанное представление для гостевой вкладки.
   * Приватный поход гостю — 404.
   */
  @Get(':id/guest')
  @ApiOperation({ summary: 'Гостевой обзор похода' })
  @ApiOkResponse({ type: GuestTripDto })
  async guestView(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<GuestTripDto> {
    return this.tripsService.guestView(authUser.id, id);
  }

  /**
   * Назначить роли участнику. Присланный список заменяет прежние.
   * Роли назначают организатор и соорганизатор, участники — никогда.
   */
  @Put(':id/participants/:userId/roles')
  @ApiOperation({ summary: 'Назначить роли участнику' })
  @ApiOkResponse({ type: TripParticipantDto })
  async setParticipantRoles(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId') targetUserId: string,
    @Body() dto: SetParticipantRolesDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.setParticipantRoles(
      authUser.id,
      id,
      targetUserId,
      dto,
    );
  }

  /**
   * Отметка свежести похода для офлайн-копии.
   *
   * Дешёвый запрос: два числа и курсоры чатов. Клиент сравнивает их
   * с тем, что помнит на момент сохранения копии, и решает, перечитывать
   * ли поход. Объявлен до `GET :id`, как и остальные «подпути».
   */
  @Get(':id/cache-state')
  @ApiOperation({ summary: 'Свежесть данных похода для офлайн-копии' })
  @ApiOkResponse({ type: TripCacheStateDto })
  async cacheState(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripCacheStateDto> {
    return this.tripsService.cacheState(authUser.id, id);
  }

  /**
   * Поход по id.
   *
   * Приватный поход для постороннего не существует: ответ — 404, а не 403,
   * чтобы перебором id нельзя было узнать, кто и куда собирается.
   */
  @Get(':id')
  @ApiOperation({ summary: 'Поход по id' })
  @ApiOkResponse({ type: TripResponseDto })
  async findOne(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripResponseDto> {
    return this.tripsService.findOne(authUser.id, id);
  }

  /**
   * Изменить поход. Присланные поля перезаписываются, отсутствующие
   * не трогаются, `null` — осознанная очистка. Если меняется маршрут,
   * индекс упоминаний объектов пересобирается.
   */
  @Patch(':id')
  @ApiOperation({ summary: 'Изменить поход' })
  @ApiOkResponse({ type: TripResponseDto })
  async update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTripDto,
  ): Promise<TripResponseDto> {
    return this.tripsService.update(authUser.id, id, dto);
  }

  /**
   * Отменить поход — решение только организатора (26.11.2026, §4.6).
   *
   * Отмена необратима и «фризит» поход как завершённый. Ручки возврата в
   * строй (`DELETE /:id/cancel`) больше нет: активация отменённого — будущая
   * фича, и оставлять половину её API значило бы обещать её сегодня.
   */
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Отменить поход' })
  @ApiOkResponse({ type: TripResponseDto })
  async cancel(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripResponseDto> {
    return this.tripsService.cancel(authUser.id, id);
  }

  /**
   * Завершить поход решением автора (20.11.2026).
   *
   * Отдельная ручка, а не поле в правке похода: завершение необратимо,
   * у него свои условия (конец по датам и все идущие вернулись) и своя
   * ошибка 409. После него правки закрываются — это не «ещё один PATCH».
   */
  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Завершить поход' })
  @ApiOkResponse({ type: TripResponseDto })
  async complete(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripResponseDto> {
    return this.tripsService.complete(authUser.id, id);
  }

  // ───────────────────────────── состав ─────────────────────────────

  /** Состав похода с ролями и статусами. Виден всем, кому виден поход. */
  @Get(':id/participants')
  @ApiOperation({ summary: 'Состав похода' })
  @ApiOkResponse({ type: ParticipantListDto })
  async listParticipants(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ParticipantListDto> {
    return this.tripsService.listParticipants(authUser.id, id);
  }

  /**
   * Свой статус участия: «иду», «пока не решил», «не иду». Организатору
   * тоже доступно — «организую, но сам не иду» законно.
   */
  @Patch(':id/participants/me')
  @ApiOperation({ summary: 'Сменить свой статус участия' })
  @ApiOkResponse({ type: TripParticipantDto })
  async updateMyStatus(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateMyStatusDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.updateMyStatus(
      authUser.id,
      id,
      dto.status,
      dto.eatsSeparately,
    );
  }

  /**
   * Отметка присутствия: себе или другому участнику (17.11.2026).
   *
   * Отдельная ручка, а не поле статуса участия: присутствие — не участие,
   * и «на маршруте» ставит любой идущий, а не только сам человек. Возврат —
   * обновлённый участник, чтобы экран заменил одну строку, а не перечитывал
   * весь состав.
   */
  @Put(':id/presence/:userId')
  @ApiOperation({ summary: 'Отметить присутствие участника' })
  @ApiOkResponse({ type: TripParticipantDto })
  async setPresence(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdatePresenceDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.setPresence(
      authUser.id,
      id,
      targetUserId,
      dto.status,
    );
  }

  /**
   * Перевести участника в «иду» (20.11.2026).
   *
   * После старта человек сам в `going` не переходит: состав добирают
   * организатор и соорганизатор. Оба случая — «добавили» и «перевели» —
   * сразу дают отметку «на маршруте», автор — тот, кто перевёл.
   */
  @Patch(':id/participants/:userId/status')
  @ApiOperation({ summary: 'Перевести участника в «иду»' })
  @ApiOkResponse({ type: TripParticipantDto })
  async setParticipantStatus(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateParticipantStatusDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.setParticipantStatus(
      authUser.id,
      id,
      targetUserId,
      dto.status,
    );
  }

  /**
   * Питание человека без аккаунта. Меняет любой идущий участник —
   * организатор или тот, кто ведёт этого человека.
   */
  @Patch(':id/participants/:userId/diet')
  @ApiOperation({ summary: 'Питание человека без аккаунта' })
  @ApiOkResponse({ type: TripParticipantDto })
  async updateParticipantDiet(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateParticipantDietDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.updateParticipantDiet(
      authUser.id,
      id,
      targetUserId,
      dto,
    );
  }

  /** Убрать человека из состава. Только организатор, и только не себя. */
  @Delete(':id/participants/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать участника из похода' })
  @ApiNoContentResponse({ description: 'Участник убран' })
  async removeParticipant(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId') targetUserId: string,
  ): Promise<void> {
    return this.tripsService.removeParticipant(authUser.id, id, targetUserId);
  }

  /**
   * Завести человека без аккаунта и сразу добавить в поход (30.10.2026).
   *
   * С 12.11.2026 это может любой идущий участник, а не только организатор:
   * заказчик попросил «должен быть любой участник». Статус — сразу `going`:
   * приглашать некуда, входа у человека нет.
   */
  @Post(':id/participants/virtual')
  @ApiOperation({ summary: 'Добавить человека без аккаунта' })
  @ApiCreatedResponse({ type: TripParticipantDto })
  async createVirtualParticipant(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateVirtualUserDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.createVirtualParticipant(authUser.id, id, dto);
  }

  /**
   * Добавить в поход уже заведённого человека без аккаунта — своего.
   * Чужой не существует (404), уже в составе — 409.
   */
  @Post(':id/participants/virtual/:userId')
  @ApiOperation({ summary: 'Добавить в поход своего человека без аккаунта' })
  @ApiCreatedResponse({ type: TripParticipantDto })
  async addVirtualParticipant(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
  ): Promise<TripParticipantDto> {
    return this.tripsService.addVirtualParticipant(
      authUser.id,
      id,
      targetUserId,
    );
  }

  // ─────────────────────── приглашения и заявки ───────────────────────

  /**
   * Тикеты похода: организатор видит все, остальные — только свои.
   */
  @Get(':id/requests')
  @ApiOperation({ summary: 'Приглашения и заявки' })
  @ApiOkResponse({ type: TripRequestListDto })
  async listRequests(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripRequestListDto> {
    return this.tripsService.listRequests(authUser.id, id);
  }

  /**
   * Пригласить (`invite`, только организатор) или подать заявку (`apply`).
   * Приглашение сразу добавляет человека в состав со статусом `invited`.
   */
  @Post(':id/requests')
  @ApiOperation({ summary: 'Пригласить или подать заявку' })
  @ApiCreatedResponse({ type: TripRequestDto })
  async createRequest(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateRequestDto,
  ): Promise<TripRequestDto> {
    return this.tripsService.createRequest(authUser.id, id, dto);
  }

  /**
   * Принять: приглашённый отвечает «иду» или «пока не решил», организатор
   * одобряет заявку. Тикет при этом закрывается.
   */
  @Post(':id/requests/:userId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Принять приглашение или одобрить заявку' })
  @ApiOkResponse({ type: TripParticipantDto })
  async acceptRequest(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId') targetUserId: string,
    @Body() dto: AcceptRequestDto,
  ): Promise<TripParticipantDto> {
    return this.tripsService.acceptRequest(
      authUser.id,
      id,
      targetUserId,
      dto.status,
    );
  }

  /**
   * Закрыть тикет: отказаться от приглашения, отозвать приглашение,
   * отклонить заявку или отозвать свою. Разница — в том, кто делает,
   * и в том, куда уходит системное сообщение.
   */
  @Delete(':id/requests/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отказаться, отозвать или отклонить' })
  @ApiNoContentResponse({ description: 'Тикет закрыт' })
  async deleteRequest(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId') targetUserId: string,
  ): Promise<void> {
    return this.tripsService.deleteRequest(authUser.id, id, targetUserId);
  }

  // ─────────────────────────── переписка ───────────────────────────

  /**
   * Чаты похода, доступные этому человеку. Гостевой видят все, кому виден
   * публичный поход; чат участников — только состав.
   */
  @Get(':id/chats')
  @ApiOperation({ summary: 'Чаты похода' })
  @ApiOkResponse({ type: TripChatListDto })
  async listChats(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TripChatListDto> {
    return this.tripsService.listChats(authUser.id, id);
  }

  /**
   * Сообщения чата: страница в хронологическом порядке. Курсор `before` —
   * id самого старого сообщения, которое уже есть у клиента.
   */
  @Get(':id/messages')
  @ApiOperation({ summary: 'Сообщения чата' })
  @ApiOkResponse({ type: TripMessageListDto })
  async listMessages(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: TripMessageQueryDto,
  ): Promise<TripMessageListDto> {
    return this.tripsService.listMessages(authUser.id, id, query);
  }

  /** Отправить сообщение. Текст — markdown, санитайз при рендере. */
  @Post(':id/messages')
  @ApiOperation({ summary: 'Отправить сообщение в чат' })
  @ApiCreatedResponse({ type: TripMessageDto })
  async sendMessage(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendTripMessageDto,
  ): Promise<TripMessageDto> {
    return this.tripsService.sendMessage(authUser.id, id, dto);
  }

  /**
   * Отметить чат похода прочитанным (28.11.2026).
   *
   * Отдельная ручка, а не `/conversations/:id/read`: гость публичного
   * похода читает гостевой чат, но в составе диалога его нет, и ручка
   * диалогов ответила бы 403. Право — то же, что на чтение чата.
   */
  @Post(':id/messages/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Чат отмечен прочитанным' })
  @ApiOperation({ summary: 'Отметить чат похода прочитанным' })
  async markChatRead(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkTripChatReadDto,
  ): Promise<void> {
    return this.tripsService.markChatRead(authUser.id, id, dto.kind);
  }

  /**
   * Изменить своё сообщение в чате похода (25.11.2026).
   *
   * Отдельная ручка, а не `/conversations/:id/messages/:messageId`: гость
   * публичного похода пишет в гостевой чат, но в составе похода его нет,
   * и ручка диалогов ответила бы ему 403. Права на само сообщение — общие
   * с личным диалогом, через `ConversationsService`.
   */
  @Patch(':id/messages/:messageId')
  @ApiOperation({ summary: 'Изменить своё сообщение в чате похода' })
  @ApiOkResponse({ type: TripMessageDto })
  async editMessage(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
    @Body() dto: EditTripMessageDto,
  ): Promise<TripMessageDto> {
    return this.tripsService.editMessage(
      authUser.id,
      id,
      String(messageId),
      dto,
    );
  }

  /**
   * Удалить своё сообщение в чате похода (25.11.2026).
   *
   * Вид чата — в query: у `DELETE` нет тела, а без вида не найти диалог.
   */
  @Delete(':id/messages/:messageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить своё сообщение в чате похода' })
  async deleteMessage(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
    @Query() query: TripMessageKindQueryDto,
  ): Promise<void> {
    return this.tripsService.deleteMessage(
      authUser.id,
      id,
      String(messageId),
      query.kind,
    );
  }
}
