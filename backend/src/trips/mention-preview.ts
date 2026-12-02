import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { GeoObject } from './entities/geo-object.entity';

/**
 * Человеческие превью упоминаний (02.12.2026).
 *
 * Сообщение хранит ссылку токеном — `[[object:716]]` или `[[user:uuid]]`,
 * и это правильно: имя подставляется при показе, поэтому переименование
 * объекта доезжает до старой переписки, а битая ссылка видна сразу.
 * Но в **превью** — строке ленты, анонсе карточки уведомления и мобильной
 * панели — токен читается как поломка: «Борис: [[user:9bd2…]]идёт».
 *
 * Поэтому вывод один раз проходит через этот модуль: id собираются из
 * текста, имена берутся из справочника и профилей **одним** запросом на
 * вид сущности, токен заменяется именем. База и тексты сообщений не
 * меняются — humanize живёт только на выводе (решение 02.12.2026).
 *
 * Почему на сервере, а не на клиенте. Превью читают три поверхности
 * (колонка, мобильная панель, строка ленты), и у клиента для каждой был бы
 * свой кеш и своя асинхронная догрузка имён. Сервер и так собирает эти
 * строки из `messages`/`notifications` и знает id; один проход здесь
 * дешевле, чем три одинаковых на фронтенде, и не мигает «токен → имя»
 * после ответа.
 *
 * Замена согласована с `frontend/src/utils/markdown.ts`: неизвестный объект
 * подписывается «объект 716», неизвестный человек — «участник <uuid>».
 * Иначе в превью и в самой переписке одна и та же битая ссылка называлась
 * бы по-разному.
 */

/**
 * Токен ссылки. Шире, чем `\d+` в `route-links.ts`: превью должно уметь
 * показать хоть что-то осмысленное и для мусорного id, а не оставить
 * квадратные скобки. Допустимость id проверяется отдельно — перед запросом.
 */
const MENTION = /\[\[(object|user):([^\]]+)\]\]/g;

/** id объекта — `bigint`; в базу уходит только безопасное целое. */
const OBJECT_ID = /^\d+$/;

/** id человека — uuid; всё остальное в запрос к `uuid`-колонке не пускаем. */
const USER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** id, которые встретились в текстах, без повторов. */
export interface MentionIds {
  objectIds: string[];
  userIds: string[];
}

/** Ключ подписи: у людей регистр uuid не важен, у объектов id числовой. */
function mentionKey(kind: string, id: string): string {
  return kind === 'user'
    ? `user:${id.toLowerCase()}`
    : `object:${id}`;
}

/**
 * Собрать id объектов и людей из текстов.
 *
 * Повторы схлопываются: одно упоминание в нескольких сообщениях — это одна
 * строка справочника, а не несколько. Некорректный id не попадает в запрос,
 * но остаётся в тексте — `humanizeMentions` подпишет его запасным словом.
 */
export function extractMentionIds(texts: readonly string[]): MentionIds {
  const objectIds = new Set<string>();
  const userIds = new Set<string>();

  for (const text of texts) {
    for (const match of text.matchAll(MENTION)) {
      const kind = match[1];
      const raw = (match[2] ?? '').trim();
      if (kind === 'object') {
        // `Number.isSafeInteger` отсекает id длиннее 2^53: такого объекта
        // всё равно нет, а сравнение с `bigint` в Postgres упало бы.
        if (OBJECT_ID.test(raw) && Number.isSafeInteger(Number(raw))) {
          objectIds.add(raw);
        }
      } else if (USER_ID.test(raw)) {
        userIds.add(raw.toLowerCase());
      }
    }
  }

  return { objectIds: [...objectIds], userIds: [...userIds] };
}

/**
 * Подставить имена вместо токенов.
 *
 * `names` — карта «ключ упоминания → имя», собранная `MentionPreview`.
 * Ненайденное имя даёт человеческое «объект 716» / «участник <uuid>»:
 * так же подписывает незнакомый токен редактор переписки.
 */
export function humanizeMentions(
  text: string,
  names: ReadonlyMap<string, string>,
): string {
  return text.replace(MENTION, (token, kind: string, raw: string) => {
    const id = raw.trim();
    const name = names.get(mentionKey(kind, id));

    if (name !== undefined) return name;

    return kind === 'object' ? `объект ${id}` : `участник ${id}`;
  });
}

/**
 * Кеш подписей на один ответ API.
 *
 * Создаётся в методе, который отдаёт список (диалоги, уведомления), и живёт
 * до конца запроса: имена общие для всех строк ответа, но наружу между
 * запросами не утекают. `resolved` помнит и ненайденные id — иначе удалённый
 * объект заставлял бы ходить в базу на каждую строку.
 */
export class MentionPreview {
  private readonly names = new Map<string, string>();
  private readonly resolved = new Set<string>();

  /**
   * Догрузить подписи для текстов, которых ещё не было в кеше.
   *
   * Объекты и люди спрашиваются отдельно, тем же `EntityManager`, что и
   * остальной ответ: превью не должно открывать второе соединение и видеть
   * другую транзакцию.
   */
  async resolve(
    manager: EntityManager,
    texts: readonly (string | null | undefined)[],
  ): Promise<void> {
    const objectIds = new Set<string>();
    const userIds = new Set<string>();

    for (const text of texts) {
      if (!text) continue;

      const ids = extractMentionIds([text]);
      for (const id of ids.objectIds) {
        if (this.resolved.has(`object:${id}`)) continue;
        this.resolved.add(`object:${id}`);
        objectIds.add(id);
      }
      for (const id of ids.userIds) {
        if (this.resolved.has(`user:${id}`)) continue;
        this.resolved.add(`user:${id}`);
        userIds.add(id);
      }
    }

    if (objectIds.size > 0) {
      const found = await manager.find(GeoObject, {
        where: { id: In([...objectIds]) },
        select: { id: true, name: true },
      });

      for (const object of found) {
        this.names.set(`object:${object.id}`, object.name);
      }
    }

    if (userIds.size > 0) {
      const found = await manager.find(User, {
        where: { id: In([...userIds]) },
        select: { id: true, displayName: true },
      });

      for (const user of found) {
        this.names.set(`user:${user.id.toLowerCase()}`, user.displayName);
      }
    }
  }

  /** Текст с именами вместо уже известных токенов. */
  render(text: string): string {
    return humanizeMentions(text, this.names);
  }
}
