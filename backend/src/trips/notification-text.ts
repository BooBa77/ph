import type { UserGender } from '../users/gender.types';
import type { NotificationKind } from './entities/notification.entity';
import { TRIP_TIME_ZONE } from './weekend';

/**
 * Приоритеты и тексты уведомлений — одно место (26.11.2026).
 *
 * §2.2 и §7 `topics/notifications.md`: приоритет — правило секции похода,
 * а тексты собираются там, где заводятся карточки. До этого шага строки
 * разошлись бы по сервисам-владельцам событий: у каждого свой заголовок,
 * свой анонс и своё «руб.» вместо «₽». Здесь лежат только чистые функции,
 * поэтому их проверяет юнит без базы.
 */

/**
 * Шкала заказчика (§2.2): 10 — деньги к действию, 9 — смена похода,
 * 8 — маршрут, 7 — деньги-напоминание, 6 — состав, 5 — подготовка,
 * 4 — роли, 3 — альманах, 0 — чаты.
 *
 * Незнакомый вид получает «средний» 5 — так новый тип не проваливается
 * в конец молча, а сразу виден в середине списка.
 */
export const NOTIFICATION_PRIORITY: Record<NotificationKind, number> = {
  money_transfer: 10,
  trip_dates: 9,
  trip_cancelled: 9,
  trip_goal: 9,
  trip_route: 8,
  payment_request: 7,
  trip_deposit: 7,
  participant_joined: 6,
  participant_left: 6,
  /**
   * Приглашение и отказ от него — состав, приоритет 6 (08.12.2026).
   * Заказчик: приглашённому не приходило уведомление, а пригласивший
   * не узнавал об отказе.
   */
  trip_invite: 6,
  invite_declined: 6,
  /**
   * Заявка на участие — 10 (заказчик, 28.11.2026).
   *
   * Это не «состав изменился», а действие, которое ждёт решения
   * организатора: карточка стоит рядом с деньгами к действию и не
   * закрывается двойной галочкой.
   */
  participant_request: 10,
  transfer_seat: 5,
  transfer_lost: 5,
  /**
   * «Трансфер: произошли изменения» — общая карточка вкладки (10.12.2026).
   * Приоритет 5: это подготовка, а не деньги и не смена похода; рядом
   * с «билетом» и «проблемами с транспортом», которые важнее.
   */
  transfer_changed: 5,
  tent_lost: 5,
  meals_layout: 5,
  meals_purchase: 5,
  role_assigned: 4,
  role_removed: 4,
  trip_expense: 5,
  almanac_created: 3,
  almanac_changed: 3,
  trip_chat: 0,
  direct_chat: 0,
  // Приёмка треков исследователей (15.12.2026): запрос картографу — к
  // действию, информация автору — спокойная лента.
  geo_track_review: 10,
  geo_track_approved: 3,
  geo_track_rejected: 3,
  geo_track_delete_request: 10,
  geo_track_delete_requested: 3,
  geo_track_deleted: 3,
  geo_track_delete_declined: 3,
  geo_track_delete_expired: 3,
  // «Просит обратить внимание» (16.12.2026): к топографам, приоритет выше
  // обычных информационных карточек — стоит рядом с запросом проверить.
  geo_track_attention: 8,
  // Загадка разгадана (18.12.2026): спокойная карточка автору.
  geo_riddle_solved: 5,
  // Флаг <!> (18.12.2026): сообщение топографам о несоответствии на объекте.
  geo_track_mismatch: 9,
  // Порог 38 км (18.12.2026): сообщение автору о переходе в «Топографы».
  geo_topographer_promoted: 5,
  // Предложение фото (18.12.2026, шаг 6): к топографам, ждёт решения.
  geo_photo_proposal: 9,
  // Вопрос членства админу сайта (шаг 6): важная карточка.
  geo_author_banned: 10,
};

/** Приоритет вида; незнакомый вид — 5 («средний»). */
export function notificationPriority(kind: NotificationKind): number {
  return NOTIFICATION_PRIORITY[kind] ?? 5;
}

/** Готовые тексты карточки: заголовок, анонс и содержимое. */
export interface NotificationText {
  title: string;
  announce: string;
  body: string;
}

/**
 * Род человека для согласования глагола (§3.0).
 *
 * `null` возможен только у строки, вставленной в обход профиля: колонка
 * `users.gender` объявлена `NOT NULL DEFAULT 'm'`. Но текст не должен
 * падать из-за данных, поэтому неизвестный род даёт форму «сделал(а)».
 */
export type TextGender = UserGender | null | undefined;

/** Согласовать глагол с полом: `agree(gender, 'назначен', 'назначена')`. */
export function agree(gender: TextGender, male: string, female: string): string {
  if (gender === 'f') return female;
  if (gender === 'm') return male;

  return `${male}(а)`;
}

/**
 * Сумма в тексте — «руб.», как решил заказчик (§3.0).
 *
 * Старые денежные тексты (`₽`) не трогаем: они уже согласованы и живут
 * своей жизнью. Здесь только новые виды, у которых «руб.» — часть решения.
 */
export function formatRub(amountRub: number): string {
  return `${amountRub} руб.`;
}

/**
 * Дата в тексте — `ДД.ММ.ГГГГ` в поясе проекта (§3.0).
 *
 * Это **снимок события**, а не пересчёт под смотрящего: человек в другом
 * поясе увидит дату, которая была в Иркутске в момент переноса. Так решил
 * заказчик, и это осознанное ограничение.
 */
export function formatTripDate(at: Date | null): string {
  if (at === null) return '—';

  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: TRIP_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(at);

  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';

  return `${value('day')}.${value('month')}.${value('year')}`;
}

/**
 * Диапазон дат для анонса: обычно «начало - конец».
 *
 * У «Планирую» бывает только начало или только конец, поэтому одна
 * недостающая дата не превращает текст в «— - —»: пишем «с …» или «до …».
 */
export function formatTripDateRange(
  startsAt: Date | null,
  endsAt: Date | null,
): string {
  if (startsAt !== null && endsAt !== null) {
    return `${formatTripDate(startsAt)} - ${formatTripDate(endsAt)}`;
  }
  if (startsAt !== null) return `с ${formatTripDate(startsAt)}`;
  if (endsAt !== null) return `до ${formatTripDate(endsAt)}`;

  return 'даты уточняются';
}

/**
 * «Запрос платежа» — адресный текст по §3.6.
 *
 * Старое «Организатор запросил платёж по походу «…»» больше не подходит:
 * карточка снова адресная, а имя похода называет заголовок секции.
 */
export function paymentRequestText(authorName: string): NotificationText {
  return {
    title: 'Запрос платежа',
    announce: 'Организатор призывает к оплате',
    body:
      `${authorName} призывает участников компенсировать расходы, ` +
      'внести залог.',
  };
}

/**
 * «Установлен залог» — прежний `trip_finance:deposit`, вид `trip_deposit`.
 *
 * Текст не меняется (решение заказчика п.8): новые заголовки и тексты
 * придут вместе с панелью в части 2.
 */
export function depositText(
  tripName: string,
  amountRub: number,
): NotificationText {
  const body =
    `В походе «${tripName}» установлен залог ` +
    `${amountRub} ₽ с человека. Залог можно покрыть расходами ` +
    'или переводом — подробности в «Бухгалтерии».';

  return { title: 'Установлен залог', announce: body, body };
}

/** Перенос дат — `trip_dates`, приоритет 9 (§3.2). */
export function tripDatesText(
  authorName: string,
  authorGender: TextGender,
  startsAt: Date | null,
  endsAt: Date | null,
): NotificationText {
  return {
    title: 'Перенос похода',
    announce: `Новые даты: ${formatTripDateRange(startsAt, endsAt)}`,
    body:
      `${authorName} ${agree(authorGender, 'изменил', 'изменила')} даты ` +
      'похода. Нужно пересмотреть разделы Трансфер, Ночёвки, Питание.',
  };
}

/**
 * Отмена похода — `trip_cancelled`, приоритет 9 (§3.3).
 *
 * Анонс и содержимое — слова заказчика дословно. Заголовок карточки в §3.3
 * не назван: она идёт без кнопок перехода, и единственное, что нужно
 * человеку в свёрнутом списке, — понять, что случилось. «Поход отменён»
 * говорит это прямо, а имя похода уже стоит в заголовке секции.
 */
export function tripCancelledText(): NotificationText {
  return {
    title: 'Поход отменён',
    announce: 'Увы и ах (((',
    body:
      'По объективным причинам поход отменяется. Снаряжение ' +
      'освобождается. Все понесённые расходы представлены к компенсации',
  };
}

/** Смена цели — `trip_goal`, приоритет 9 (§3.4). */
export function tripGoalText(goalName: string): NotificationText {
  return {
    title: 'Смена цели похода',
    announce: goalName,
    body:
      'Нас невозможно сбить с пути, нам пофигу куда идти. Что-то ' +
      `не сложилось, но мы не унываем и теперь это — ${goalName}`,
  };
}

/** Изменение маршрута — `trip_route`, приоритет 8 (§3.5). */
export function tripRouteText(routeText: string): NotificationText {
  return {
    title: 'Изменение маршрута похода',
    // Анонс — тот же маршрут: до 75 символов его обрезает клиент.
    announce: routeText,
    body: routeText,
  };
}

/**
 * Заявка на участие — `participant_request`, приоритет 10 (28.11.2026).
 *
 * Тексты заказчика дословно: заголовок «Запрос на участие», анонс — имя
 * кандидата, содержимое — «… желает принять участие». Аватарку и ссылку
 * на профиль карточка берёт из колонок `subject_*`, поэтому `body`
 * остаётся простым текстом для тех, кто карточку ещё не рисует.
 */
export function participantRequestText(name: string): NotificationText {
  return {
    title: 'Запрос на участие',
    announce: name,
    body: `${name} желает принять участие`,
  };
}

/** Новый участник — `participant_joined`, приоритет 6 (§3.8). */
export function participantJoinedText(
  name: string,
  gender: TextGender,
): NotificationText {
  return {
    title: 'Новый участник',
    announce: name,
    body: `${name} ${agree(gender, 'готов', 'готова')} участвовать`,
  };
}

/**
 * Отказ от участия — `participant_left`, приоритет 6 (§3.9).
 *
 * Про `declined` добавляется «и покинул(а) группу»: переход в `maybe` или
 * `helping` — это не выход, а смена планов.
 */
export function participantLeftText(
  name: string,
  gender: TextGender,
  status: string,
): NotificationText {
  const prefix = `${name} не может принять участие в походе`;
  const body =
    status === 'declined'
      ? `${prefix} и ${agree(gender, 'покинул', 'покинула')} группу.`
      : prefix;

  return { title: 'Отказ от участия', announce: name, body };
}

/**
 * Приглашение в поход — `trip_invite` (08.12.2026).
 *
 * Заказчик: «приглашённому участнику не пришло уведомление о том, что его
 * приглашают». Раньше приглашение жило только в составе и в системном
 * сообщении чужого чата. Карточка адресная: получатель — приглашённый,
 * а имя пригласившего в тексте, потому что людей в походе несколько.
 */
export function tripInviteText(
  inviterName: string,
  tripTitle: string,
): NotificationText {
  return {
    title: 'Приглашение в поход',
    announce: tripTitle,
    body: `${inviterName} приглашает тебя в поход «${tripTitle}»`,
  };
}

/**
 * Отказ от приглашения — `invite_declined` (08.12.2026).
 *
 * Получатель — тот, кто позвал (и организатор, если звал не он): раньше
 * отказ был виден только системной строкой в чате участников.
 */
export function inviteDeclinedText(
  inviteeName: string,
  tripTitle: string,
): NotificationText {
  return {
    title: 'Отказ от приглашения',
    announce: inviteeName,
    body: `${inviteeName} не сможет принять участие в походе «${tripTitle}»`,
  };
}

/**
 * Формы названий ролей для текстов (§3.15–§3.16).
 *
 * Справочник ролей — данные, а не код, поэтому падежи нельзя вывести
 * алгоритмом. Заказчик зафиксировал шесть ролей 17.11.2026; для незнакомой
 * роли остаётся название в нижнем регистре — лучше, чем «назначен (null)»,
 * и повод дописать форму, когда роль появится.
 */
interface RoleForms {
  instrumental: string;
  genitive: string;
}

const ROLE_FORMS: Record<string, RoleForms> = {
  organizer: { instrumental: 'организатором', genitive: 'организатора' },
  coOrganizer: { instrumental: 'соорганизатором', genitive: 'соорганизатора' },
  doctor: { instrumental: 'медиком', genitive: 'медика' },
  photographer: { instrumental: 'фотографом', genitive: 'фотографа' },
  quartermaster: { instrumental: 'завхозом', genitive: 'завхоза' },
  repairman: { instrumental: 'реммастером', genitive: 'реммастера' },
  technicalLeader: {
    instrumental: 'техническим лидером',
    genitive: 'технического лидера',
  },
};

/** Падежи роли; незнакомая роль — её название в нижнем регистре. */
export function roleForms(role: { code: string; name: string }): RoleForms {
  return (
    ROLE_FORMS[role.code] ?? {
      instrumental: role.name.toLowerCase(),
      genitive: role.name.toLowerCase(),
    }
  );
}

/** Роль назначена — `role_assigned`, приоритет 4 (§3.15). */
export function roleAssignedText(
  name: string,
  gender: TextGender,
  role: { code: string; name: string },
): NotificationText {
  const body =
    `${name} ${agree(gender, 'назначен', 'назначена')} ` +
    `${roleForms(role).instrumental} похода`;

  return { title: `${role.name} похода`, announce: body, body };
}

/** Роль снята — `role_removed`, приоритет 4 (§3.16). */
export function roleRemovedText(
  name: string,
  gender: TextGender,
  role: { code: string; name: string },
): NotificationText {
  const body =
    `${name} ${agree(gender, 'освобождён', 'освобождена')} от роли ` +
    roleForms(role).genitive;

  return { title: 'Снятие роли', announce: body, body };
}

/**
 * Общественный расход — `trip_expense`, приоритет 5 (§3.17).
 *
 * Анонс без глагола («Анна Продукты 300 руб.»), содержимое с глаголом:
 * в свёрнутой карточке важнее «кто и сколько», в раскрытой — что сделано.
 */
export function tripExpenseText(
  payerName: string,
  payerGender: TextGender,
  description: string,
  amountRub: number,
): NotificationText {
  const amount = formatRub(amountRub);

  return {
    title: 'Общественный расход',
    announce: `${payerName} ${description} ${amount}`,
    body: `${payerName} ${agree(payerGender, 'оплатил', 'оплатила')} ${description} ${amount}`,
  };
}

/** Альманах создан — `almanac_created`, приоритет 3 (§3.18). */
export function almanacCreatedText(): NotificationText {
  return {
    title: 'Альманах',
    announce: 'создан альманах похода',
    body: 'Организатор создал альманах похода из записей участников',
  };
}

/** Альманах изменён — `almanac_changed`, приоритет 3 (§3.19). */
export function almanacChangedText(
  authorName: string,
  authorGender: TextGender,
): NotificationText {
  return {
    title: 'Альманах',
    announce: 'Альманах похода изменён',
    body: `${authorName} ${agree(authorGender, 'дополнил', 'дополнила')} альманах похода`,
  };
}

/**
 * Билет на проезд — `transfer_seat`, приоритет 5 (§3.10).
 *
 * Карточка личная: человек стал **принятым** пассажиром личного автомобиля.
 * Анонс называет машину, чтобы свёрнутая карточка отвечала на вопрос «куда
 * меня посадили», а содержимое — что произошло. Марки и номера может не быть
 * (свой транспорт без карточки техники в каталоге): тогда анонс остаётся
 * «водитель {имя}» — «водитель Анна, , » не читается.
 */
export function transferSeatText(
  driverName: string,
  vehicleTitle: string | null,
  vehiclePlate: string | null,
): NotificationText {
  const vehicle =
    vehicleTitle !== null && vehiclePlate !== null
      ? `${vehicleTitle}, ${vehiclePlate}`
      : null;

  return {
    title: 'Билет на проезд',
    announce: vehicle
      ? `водитель ${driverName}, ${vehicle}`
      : `водитель ${driverName}`,
    body: `Ты добавлен пассажиром в автомобиль, водитель ${driverName}`,
  };
}

/**
 * Проблемы с транспортом — `transfer_lost`, приоритет 5 (§3.11).
 *
 * Текст не называет ни машину, ни поход: место потеряно, и это всё, что
 * важно. Ключ дедупликации — поход, поэтому потеря второй машины обновляет
 * ту же карточку, а не заводит вторую.
 *
 * **«Туда», а не «обратно»** (10.12.2026, замечание владельца). Раньше
 * карточка приходила на потерю любого места, включая обратный рейс, и
 * «тебе не на чем ехать в поход» звучало неправдой: домой человек как-то
 * вернётся, а дорога «туда» ещё планируется. Теперь считается только
 * «туда», поэтому и тело говорит про место в трансфере, а не про
 * конкретный автомобиль: рейс «туда» бывает и поездом.
 */
export function transferLostText(): NotificationText {
  return {
    title: 'Проблемы с транспортом',
    announce: 'Тебе не на чем ехать в поход',
    body: 'В трансфере «туда» у тебя не осталось места — проверь, как ты едешь',
  };
}

/**
 * «Трансфер: произошли изменения» — `transfer_changed`, приоритет 5.
 *
 * Общая карточка вкладки (10.12.2026): владелец попросил сообщать о прочих
 * правках в «Трансфере» — изменении рейсов и посадок, — а не только о
 * потере места. Заголовок называет раздел, а не поход: секцию панели
 * поход называет сама, и имя в заголовке обрывало строку на узкой колонке
 * (та же причина, что у чатов, 09.12.2026).
 *
 * «Прочие» — значит карточку не получает тот, кому в этом же действии ушло
 * личное «проблемы с транспортом»: две карточки об одном событии человеку
 * ничего не объясняют (§3.11, то же правило, что у «билета»).
 */
export function transferChangedText(): NotificationText {
  return {
    title: 'Трансфер: произошли изменения',
    announce: 'Изменились рейсы или посадка',
    body: 'В «Трансфере» изменились рейсы или посадка. Открой раздел, чтобы посмотреть, как ты едешь.',
  };
}

/**
 * Проблемы с палаткой — `tent_lost`, приоритет 5 (§3.12).
 *
 * Анонс согласуется с полом (§3.0): «остался» / «осталась». Рода нет —
 * «остался(а)», как и у остальных текстов.
 */
export function tentLostText(gender: TextGender): NotificationText {
  return {
    title: 'Проблемы с палаткой',
    // Согласуется только глагол: `agree` на всей фразе дал бы
    // «Ты остался без палатки(а)».
    announce: `Ты ${agree(gender, 'остался', 'осталась')} без палатки`,
    body: 'Палатка, в которую тебя определили, стала недоступна',
  };
}

/**
 * Раскладка — `meals_layout`, приоритет 5 (§3.13).
 *
 * Без слова «завхоз»: общую раскладку правит и организатор, и
 * соорганизатор, и роль тут ни при чём — важен сам факт правки.
 */
export function mealsLayoutText(
  authorName: string,
  authorGender: TextGender,
): NotificationText {
  const body = `${authorName} ${agree(authorGender, 'изменил', 'изменила')} раскладку`;

  return { title: 'Раскладка', announce: body, body };
}

/**
 * Строка системного сообщения в чат питания (§3.14).
 *
 * Та же фраза, что в содержимом карточки, но без слова «общие»: в чате еды
 * и так речь об общих продуктах, а карточка говорит это явно. Обе строки
 * здесь рядом, чтобы род глагола не согласовали в двух местах по-разному.
 */
export function mealsPurchaseMessage(
  buyerName: string,
  buyerGender: TextGender,
): string {
  return `${buyerName} ${agree(buyerGender, 'закупил', 'закупила')} продукты`;
}

/**
 * Закупка продуктов — `meals_purchase`, приоритет 5 (§3.14).
 *
 * Покупателя можно выбрать (в том числе виртуального), поэтому имя в тексте
 * — имя покупателя, а не того, кто поставил галочку. Анонс — только имя:
 * в свёрнутой карточке важно «кто», подробность даёт раскрытие.
 */
export function mealsPurchaseText(
  buyerName: string,
  buyerGender: TextGender,
): NotificationText {
  return {
    title: 'Закупка продуктов',
    announce: buyerName,
    body: `${buyerName} ${agree(buyerGender, 'закупил', 'закупила')} общие продукты`,
  };
}

/**
 * Анонс карточки чата: «автор: последнее сообщение» (§3.20).
 *
 * У личного диалога `senderName` — собеседник, у чата похода — автор
 * сообщения. Имя необязательно: системная строка без автора остаётся
 * просто текстом. Содержимое по-прежнему хранит только текст сообщения:
 * старый фронт рисует его в свёрнутой карточке.
 */
export function chatAnnounce(senderName: string | null, body: string): string {
  return senderName ? `${senderName}: ${body}` : body;
}
