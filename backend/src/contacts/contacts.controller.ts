import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { ContactsService } from './contacts.service';
import {
  AddContactGroupMemberDto,
  ContactGroupDto,
  ContactGroupListDto,
  ContactGroupMemberDto,
  ContactGroupNameDto,
  TripMateListDto,
} from './dto/contact.dto';

/**
 * «Контакты»: одногруппники и кастомные группы (30.11.2026).
 *
 * Ручек «Родных» здесь нет: они остались в `UsersController`
 * (`users/me/family`) и в этом шаге не менялись — заказчик сказал
 * «Родню пропускаем». Путь под `users/me/…` выбран, чтобы всё личное
 * человека жило в одном месте и `GET /users/:id` не перехватывал
 * статические адреса: у `:id` один сегмент, `users/me/contacts` им
 * не ловится.
 */
@ApiTags('contacts')
@Controller('users/me/contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  /**
   * Одногруппники: с кем уже сходил в завершённый поход.
   *
   * Отдаются и исключённые, которые пока не вернулись: экран показывает
   * их отдельной строкой с «Вернуть». Живёт отдельным запросом, а не
   * полем `GET /users/me/family`: у секций разные источники (семья —
   * `family_links`, одногруппники — походы), и склеивать их значило бы
   * тащить походы в запрос про родных.
   */
  @Get('trip-mates')
  @ApiOperation({ summary: 'Одногруппники — с кем уже сходил в поход' })
  @ApiOkResponse({ type: TripMateListDto })
  async listTripMates(
    @CurrentUser() authUser: AuthUser,
  ): Promise<TripMateListDto> {
    return this.contacts.listTripMates(authUser.id);
  }

  /** Исключить человека из «Одногруппников». Повтор — тоже 204. */
  @Post('trip-mates/:userId/exclude')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Исключить человека из одногруппников' })
  @ApiNoContentResponse({ description: 'Человек исключён' })
  async excludeTripMate(
    @CurrentUser() authUser: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.contacts.excludeTripMate(authUser.id, userId);
  }

  /** Вернуть исключённого: снять отметку, человек снова в списке. */
  @Delete('trip-mates/:userId/exclude')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Вернуть человека в одногруппники' })
  @ApiNoContentResponse({ description: 'Отметка об исключении снята' })
  async restoreTripMate(
    @CurrentUser() authUser: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.contacts.restoreTripMate(authUser.id, userId);
  }

  /** Мои кастомные группы с составом. */
  @Get('groups')
  @ApiOperation({ summary: 'Мои группы контактов' })
  @ApiOkResponse({ type: ContactGroupListDto })
  async listGroups(
    @CurrentUser() authUser: AuthUser,
  ): Promise<ContactGroupListDto> {
    return { groups: await this.contacts.listGroups(authUser.id) };
  }

  /** Завести группу: только имя, состав добавляется отдельно. */
  @Post('groups')
  @ApiOperation({ summary: 'Завести группу контактов' })
  @ApiCreatedResponse({ type: ContactGroupDto })
  async createGroup(
    @CurrentUser() authUser: AuthUser,
    @Body() dto: ContactGroupNameDto,
  ): Promise<ContactGroupDto> {
    return this.contacts.createGroup(authUser.id, dto.name);
  }

  /** Переименовать свою группу. Чужая — 404. */
  @Patch('groups/:groupId')
  @ApiOperation({ summary: 'Переименовать группу контактов' })
  @ApiOkResponse({ type: ContactGroupDto })
  async renameGroup(
    @CurrentUser() authUser: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: ContactGroupNameDto,
  ): Promise<ContactGroupDto> {
    return this.contacts.renameGroup(authUser.id, groupId, dto.name);
  }

  /** Удалить свою группу вместе с составом. */
  @Delete('groups/:groupId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить группу контактов' })
  @ApiNoContentResponse({ description: 'Группа удалена' })
  async deleteGroup(
    @CurrentUser() authUser: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ): Promise<void> {
    return this.contacts.deleteGroup(authUser.id, groupId);
  }

  /** Добавить человека в группу; повторное добавление — тот же ответ. */
  @Post('groups/:groupId/members')
  @ApiOperation({ summary: 'Добавить человека в группу' })
  @ApiCreatedResponse({ type: ContactGroupMemberDto })
  async addMember(
    @CurrentUser() authUser: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: AddContactGroupMemberDto,
  ): Promise<ContactGroupMemberDto> {
    return this.contacts.addMember(authUser.id, groupId, dto.userId);
  }

  /** Убрать человека из группы. */
  @Delete('groups/:groupId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Убрать человека из группы' })
  @ApiNoContentResponse({ description: 'Человек убран из группы' })
  async removeMember(
    @CurrentUser() authUser: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.contacts.removeMember(authUser.id, groupId, userId);
  }
}
