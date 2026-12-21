import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CalendarActivityType } from '../calendar/entities/activity-type.entity';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { UserGroup } from '../users/entities/user-group.entity';
import { UserGroupMember } from '../users/entities/user-group-member.entity';
import { Conversation } from './entities/conversation.entity';
import { ConversationMember } from './entities/conversation-member.entity';
import { GeoObject } from './entities/geo-object.entity';
import { ObjectVisit } from './entities/object-visit.entity';
import { ProjectHistoryEntry } from './entities/project-history.entity';
import { Message } from './entities/message.entity';
import { MessageAction } from './entities/message-action.entity';
import { Notification } from './entities/notification.entity';
import { Role } from './entities/role.entity';
import { RoleTabPermission } from './entities/role-tab-permission.entity';
import { TripDateVariant } from './entities/trip-date-variant.entity';
import { TripAlmanacEntry } from './entities/trip-almanac-entry.entity';
import { TripAlmanacSnapshot } from './entities/trip-almanac-snapshot.entity';
import { TripAlmanacPhoto } from './entities/trip-almanac-photo.entity';
import { TripCoverProposal } from './entities/trip-cover-proposal.entity';
import { TripImpression } from './entities/trip-impression.entity';
import { TripTrack } from './entities/trip-track.entity';
import { TripDiaryEntry } from './entities/trip-diary-entry.entity';
import { TripDiaryPhoto } from './entities/trip-diary-photo.entity';
import { TripMealAllocation } from './entities/trip-meal-allocation.entity';
import { TripProduct } from './entities/trip-product.entity';
import { TripMealCheck } from './entities/trip-meal-check.entity';
import { TripMealDishExclusion } from './entities/trip-meal-dish-exclusion.entity';
import { TripMealDishIngredient } from './entities/trip-meal-dish-ingredient.entity';
import { TripMealDish } from './entities/trip-meal-dish.entity';
import { TripMealLine } from './entities/trip-meal-line.entity';
import { TripMealPackage } from './entities/trip-meal-package.entity';
import { TripMeal } from './entities/trip-meal.entity';
import { TripMembershipRequest } from './entities/trip-membership-request.entity';
import { TripParticipantRole } from './entities/trip-participant-role.entity';
import { TripParticipant } from './entities/trip-participant.entity';
import { TripCompensation } from './entities/trip-compensation.entity';
import { TripDepositAdjustment } from './entities/trip-deposit-adjustment.entity';
import { TripDepositForfeit } from './entities/trip-deposit-forfeit.entity';
import { TripExpense } from './entities/trip-expense.entity';
import { TripExpenseShare } from './entities/trip-expense-share.entity';
import { TripRouteElement } from './entities/trip-route-element.entity';
import { TripRouteLodger } from './entities/trip-route-lodger.entity';
import { TripRouteNight } from './entities/trip-route-night.entity';
import { TripRouteSleeping } from './entities/trip-route-sleeping.entity';
import { TripTransferLeg } from './entities/trip-transfer-leg.entity';
import { TripTransferPassenger } from './entities/trip-transfer-passenger.entity';
import { TripType } from './entities/trip-type.entity';
import { Trip } from './entities/trip.entity';
import { Vehicle } from './entities/vehicle.entity';
import { TripsController } from './trips.controller';
import { TripEventsController } from './trip-events.controller';
import { TripContentInterceptor } from './trip-content.interceptor';
import { AnnouncesEventsService } from './announces-events.service';
import { TripEventsService } from './trip-events.service';
import { RouteEventsModule } from '../routes/route-events.module';
import { TripsService } from './trips.service';
import { TripMealsController } from './trip-meals.controller';
import { TripMealsEventsController } from './trip-meals-events.controller';
import { TripMealsService } from './trip-meals.service';
import { TripFinanceController } from './trip-finance.controller';
import { TripFinanceEventsController } from './trip-finance-events.controller';
import { TripFinanceService } from './trip-finance.service';
import { TripDiaryController } from './trip-diary.controller';
import { TripDiaryEventsController } from './trip-diary-events.controller';
import { TripPhotosController } from './trip-photos.controller';
import { TripPhotosService } from './trip-photos.service';
import { TripCoverController } from './trip-cover.controller';
import { TripCoverService } from './trip-cover.service';
import { TripTracksController } from './trip-tracks.controller';
import { TripTracksService } from './trip-tracks.service';
import { TripAlmanacService } from './trip-almanac.service';
import { TripDiaryService } from './trip-diary.service';
import { TripMyMealsController } from './trip-my-meals.controller';
import { TripRouteController } from './trip-route.controller';
import { TripRouteService } from './trip-route.service';
import { TripTransferController } from './trip-transfer.controller';
import { TripTransferService } from './trip-transfer.service';
import { VehiclesController } from './vehicles.controller';
import { VehiclesService } from './vehicles.service';
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { ConversationEventsService } from './conversation-events.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MessageActionsController } from './message-actions.controller';
import { MessageActionsService } from './message-actions.service';
import { ObjectsController } from './objects.controller';
import { ObjectCommunityController } from './object-community.controller';
import { ObjectCommunityService } from './object-community.service';
import { NakarteTrackService } from './nakarte-track';
import { ObjectsImportService } from './objects-import.service';
import { ObjectSubmissionsService } from './object-submissions.service';
import { ObjectsService } from './objects.service';

/**
 * Домен походов: справочник географических объектов, роли, сами походы,
 * их варианты дат, типы, участники, заявки и чаты.
 *
 * `CalendarActivityType` в `forFeature` нужен ради одной проверки —
 * существования id типа похода перед вставкой в `trip_types`, — и это
 * ровно тот случай, что `User` в `CalendarModule`: сущность принадлежит
 * другому домену, но проверка нужна здесь. Ходить за ней через
 * `CalendarService` незачем: справочник читается, а не меняется.
 *
 * `UsersModule` — ради людей без аккаунта (30.10.2026): создание строки
 * `users` и правило «`is_virtual` и создатель пишутся вместе» живут
 * в `UsersService`, а состав похода — здесь. Цикла нет: `UsersModule`
 * про походы ничего не знает.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      GeoObject,
      ObjectVisit,
      ProjectHistoryEntry,
      Role,
      RoleTabPermission,
      Trip,
      TripDateVariant,
      TripDiaryEntry,
      TripDiaryPhoto,
      TripAlmanacEntry,
      TripAlmanacPhoto,
      TripAlmanacSnapshot,
      TripImpression,
      TripCoverProposal,
      TripTrack,
      TripMeal,
      TripMealDish,
      // Состав снимка блюда (14.12.2026): снимок рецепта, а не ссылка.
      TripMealDishIngredient,
      TripMealLine,
      TripMealPackage,
      TripProduct,
      TripMealAllocation,
      TripMealCheck,
      TripMealDishExclusion,
      TripRouteElement,
      TripRouteNight,
      TripRouteSleeping,
      TripRouteLodger,
      TripTransferLeg,
      TripTransferPassenger,
      Vehicle,
      TripType,
      TripParticipant,
      TripParticipantRole,
      TripMembershipRequest,
      TripExpense,
      TripExpenseShare,
      TripCompensation,
      TripDepositAdjustment,
      TripDepositForfeit,
      Conversation,
      ConversationMember,
      Message,
      MessageAction,
      Notification,
      CalendarActivityType,
      // Состав сообщества (05.12.2026): группы читаются и меняются
      // админским экраном, поэтому репозитории нужны здесь.
      UserGroup,
      UserGroupMember,
    ]),
    UsersModule,
    // Фото похода и дневника (06.12.2026): StorageService не знает про
    // походы, поэтому модуль хранилища импортируется отдельно.
    StorageModule,
    // Канал «Маршрутов»: завершение похода на основе маршрута сообщает
    // карточке маршрута, что прохождения изменились.
    RouteEventsModule,
  ],
  controllers: [
    TripsController,
    // Поток изменений похода для гостя (28.11.2026): только сигнал, без данных.
    TripEventsController,
    TripMealsController,
    TripMealsEventsController,
    TripFinanceController,
    TripFinanceEventsController,
    TripDiaryController,
    TripDiaryEventsController,
    // Фото похода и дневника (06.12.2026).
    TripPhotosController,
    // Предложения обложки (12.12.2026).
    TripCoverController,
    // Треки похода (12.12.2026).
    TripTracksController,
    TripMyMealsController,
    TripRouteController,
    TripTransferController,
    VehiclesController,
    ObjectsController,
    ObjectCommunityController,
    MessageActionsController,
    ConversationsController,
    NotificationsController,
  ],
  providers: [
    // Глобальный перехватчик: поднимает отметку свежести похода на любой
    // правке `/trips/:id/...`. Покрытие задаётся маршрутом, а не списком
    // сервисов — см. `trip-content.interceptor.ts`.
    {
      provide: APP_INTERCEPTOR,
      useClass: TripContentInterceptor,
    },
    TripsService,
    TripEventsService,
    // Общий канал «лента „Анонсы“ изменилась» (30.11.2026).
    AnnouncesEventsService,
    TripFinanceService,
    TripDiaryService,
    TripAlmanacService,
    TripPhotosService,
    TripCoverService,
    TripTracksService,
    TripMealsService,
    TripRouteService,
    TripTransferService,
    VehiclesService,
    ObjectsService,
    // Обмен справочником книгой XLSX (04.12.2026): выгрузка, превью, запись.
    ObjectsImportService,
    // Картограф и исследователь (05.12.2026): права по группе и история.
    ObjectSubmissionsService,
    // Трек nakarte: имя и точка из `nktl` (05.12.2026).
    NakarteTrackService,
    // Админский экран «Географическое сообщество» (05.12.2026).
    ObjectCommunityService,
    MessageActionsService,
    ConversationsService,
    // Канал событий переписки: ключ — человек, а не диалог (24.11.2026).
    ConversationEventsService,
    // Уведомления правой панели (24.11.2026, §14 `messages.md`).
    NotificationsService,
  ],
  exports: [
    TripsService,
    TripEventsService,
    TripFinanceService,
    TripDiaryService,
    TripAlmanacService,
    TripPhotosService,
    TripCoverService,
    TripTracksService,
    TripMealsService,
    TripRouteService,
    TripTransferService,
    VehiclesService,
    ObjectsService,
    MessageActionsService,
    ConversationsService,
    ConversationEventsService,
    NotificationsService,
    // Гео-слой «Треки и маршруты» (15.12.2026) берёт геометрию по ссылке
    // nakarte тем же сервисом, что и треки походов.
    NakarteTrackService,
  ],
})
export class TripsModule {}
