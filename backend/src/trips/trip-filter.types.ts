import { TRIP_STATUSES } from './trip.types';

/**
 * Пять состояний похода в фильтре «Готовность» (30.11.2026).
 *
 * Заказчик: «в настройках шаблона Анонса секция Готовность, нужны флаги:
 * „Мечта“, „Планируемые“, „Решённые“, „Завершённые“, „Отменённые“».
 *
 * Три первых — это `trips.status`, готовность подготовки. Последние два —
 * **итоги жизни похода**: `completed_at` и `cancelled_at`, которые статус
 * не затирают (отменённый «решённый» поход остаётся `decided`). Поэтому
 * для ленты это отдельные значения фильтра, а не расширение
 * `TRIP_STATUSES`: в форме похода и в CHECK базы готовность остаётся
 * прежней тройкой.
 *
 * Значения одного свойства складываются по «ИЛИ», поэтому поход попадает
 * ровно в один флажок: «решённые» — это `decided` **и не** завершённый
 * **и не** отменённый, иначе отметка «Завершённые» задваивала бы строки.
 */
export const TRIP_FILTER_STATUSES = [
  ...TRIP_STATUSES,
  'completed',
  'cancelled',
] as const;

export type TripFilterStatus = (typeof TRIP_FILTER_STATUSES)[number];

/**
 * Даты в шаблоне фильтра ленты походов (28.11.2026).
 *
 * Значение — не одно, поэтому у даты два вида: **пресет** («следующие
 * выходные», «сейчас», «прошедшие выходные») и **произвольный диапазон**
 * «с… по…». Несколько значений одного свойства соединяются по «ИЛИ»:
 * «следующие выходные **или** первая неделя июля». Заказчик назвал ровно
 * три пресета и сказал «другие добавим позже», поэтому список короткий;
 * старые значения адреса (`upcoming`, `past`, `undated`) продолжают
 * работать в параметре `when`, но в шаблон их не кладём.
 *
 * Диапазон — календарные дни в поясе проекта, границы включительные.
 */
export const TRIP_FILTER_DATE_PRESETS = [
  'weekend',
  'past_weekend',
  'ongoing',
] as const;

export type TripFilterDatePreset = (typeof TRIP_FILTER_DATE_PRESETS)[number];

export interface TripFilterDatePresetValue {
  kind: TripFilterDatePreset;
}

export interface TripFilterDateRange {
  kind: 'range';
  /** Первый день, `YYYY-MM-DD`. */
  from: string;
  /** Последний день, `YYYY-MM-DD`, включительно. */
  to: string;
}

export type TripFilterDate = TripFilterDatePresetValue | TripFilterDateRange;

/**
 * Значения одного шаблона.
 *
 * `null` — «любое»: параметр в запрос ленты не уходит. Это **не то же
 * самое**, что `false`: `false` просит только некоммерческие походы.
 * Пустой массив у списков — тоже «любое».
 *
 * Люди хранятся id-шниками реальных аккаунтов: людей без аккаунта выбрать
 * нельзя — в чужом походе такой человек не опознаётся, он принадлежит
 * своему создателю.
 */
export interface TripFilterValues {
  isCommercial: boolean | null;
  isOfficial: boolean | null;
  /** Чекбокс «открытое участие» заказчика. */
  openParticipation: boolean | null;
  /** Есть ли в походе хоть одна ночёвка (любого вида). */
  hasOvernight: boolean | null;
  activityTypeIds: number[];
  goalObjectIds: string[];
  statuses: TripFilterStatus[];
  dates: TripFilterDate[];
  /** Походы, где идёт хотя бы один из этих людей. */
  interestingUserIds: string[];
  /** Походы, где идёт хотя бы один из этих людей, скрываются — сильнее «интересных». */
  excludedUserIds: string[];
}

/** Пустой фильтр: все свойства «любые». */
export function emptyFilterValues(): TripFilterValues {
  return {
    isCommercial: null,
    isOfficial: null,
    openParticipation: null,
    hasOvernight: null,
    activityTypeIds: [],
    goalObjectIds: [],
    statuses: [],
    dates: [],
    interestingUserIds: [],
    excludedUserIds: [],
  };
}

/** Имя шаблона, который получает каждый новый человек. */
export const DEFAULT_FILTER_NAME = 'Следующие выходные';

/**
 * Шаблон по умолчанию: только «следующие выходные».
 *
 * Остальные свойства «любые» намеренно: шаблон отвечает на вопрос «куда
 * пойти в ближайшие выходные», а сузить его — дело человека.
 */
export function defaultFilterValues(): TripFilterValues {
  return { ...emptyFilterValues(), dates: [{ kind: 'weekend' }] };
}

const STATUS_SET = new Set<string>(TRIP_FILTER_STATUSES);

/** Существует ли такой календарный день (31 февраля — нет). */
function isValidDay(value: string): boolean {
  if (!DATE_RE.test(value)) return false;

  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function booleanOrNull(value: unknown, field: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value;
  throw new Error(`Поле «${field}» должно быть true, false или отсутствовать`);
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error(`Поле «${field}» должно быть списком`);
  }
  return [...new Set(value.map((item) => String(item)))];
}

function numberArray(value: unknown, field: string): number[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error(`Поле «${field}» должно быть списком`);
  }

  return [
    ...new Set(
      value.map((item) => {
        const parsed = Number(item);
        if (!Number.isSafeInteger(parsed) || parsed <= 0) {
          throw new Error(`Поле «${field}» должно содержать id из справочника`);
        }
        return parsed;
      }),
    ),
  ];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Разбор дат шаблона.
 *
 * Проверяются форма и существование даты: `2026-02-31` — не «почти дата»,
 * а ошибка, и молча превращать её в 3 марта нельзя — человек увидел бы
 * не тот фильтр, который задал.
 */
function dates(value: unknown): TripFilterDate[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error('Поле «Даты» должно быть списком');
  }

  const result: TripFilterDate[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (typeof item !== 'object' || item === null) {
      throw new Error('Дата фильтра должна быть объектом');
    }

    const kind = (item as { kind?: unknown }).kind;

    if (kind === 'range') {
      const from = (item as { from?: unknown }).from;
      const to = (item as { to?: unknown }).to;

      if (typeof from !== 'string' || !DATE_RE.test(from)) {
        throw new Error('Начало диапазона должно быть датой ГГГГ-ММ-ДД');
      }
      if (typeof to !== 'string' || !DATE_RE.test(to)) {
        throw new Error('Конец диапазона должен быть датой ГГГГ-ММ-ДД');
      }
      if (!isValidDay(from) || !isValidDay(to)) {
        throw new Error('Диапазон дат содержит несуществующую дату');
      }

      const key = `range:${from}:${to}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ kind: 'range', from, to });
      }
      continue;
    }

    if (
      typeof kind === 'string' &&
      (TRIP_FILTER_DATE_PRESETS as readonly string[]).includes(kind)
    ) {
      const key = `preset:${kind}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ kind: kind as TripFilterDatePreset });
      }
      continue;
    }

    throw new Error('Неизвестный вид даты в фильтре');
  }

  return result;
}

/**
 * Привести присланные значения к полному виду.
 *
 * Ошибки — исключением с русским текстом: контроллер превращает его
 * в 400. Молчаливое «проигнорируем непонятное поле» здесь хуже: человек
 * сохранил бы фильтр, который фильтрует не то, что он выбрал.
 */
export function normalizeFilterValues(raw: unknown): TripFilterValues {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;

  const statuses = stringArray(source.statuses, 'Готовность');
  for (const status of statuses) {
    if (!STATUS_SET.has(status)) {
      throw new Error('Недопустимая готовность в фильтре');
    }
  }

  return {
    isCommercial: booleanOrNull(source.isCommercial, 'Коммерция'),
    isOfficial: booleanOrNull(source.isOfficial, 'Официальность'),
    openParticipation: booleanOrNull(
      source.openParticipation,
      'Открытое участие',
    ),
    hasOvernight: booleanOrNull(source.hasOvernight, 'Ночёвка'),
    activityTypeIds: numberArray(source.activityTypeIds, 'Тип активности'),
    goalObjectIds: stringArray(source.goalObjectIds, 'Цель'),
    statuses: statuses as TripFilterStatus[],
    dates: dates(source.dates),
    interestingUserIds: stringArray(
      source.interestingUserIds,
      'Интересные участники',
    ),
    excludedUserIds: stringArray(
      source.excludedUserIds,
      'Участники, с которыми не рассматриваются',
    ),
  };
}
