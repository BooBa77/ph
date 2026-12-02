import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';

import {
  MentionPreview,
  extractMentionIds,
  humanizeMentions,
} from './mention-preview';

/**
 * Человеческие превью упоминаний (02.12.2026).
 *
 * Чистые правила проверяются без базы: какие id считаются ссылками, как
 * подписывается ненайденное имя и что повторный проход не ходит в базу
 * второй раз. Само соединение с `messages`/`notifications` проверяет живой
 * экран и e2e.
 */

const ANNA = '9bd2e553-4321-4877-a6ab-71b991d942b1';

/** Менеджер, который отвечает на `find` по сущности и считает вызовы. */
function fakeManager(rows: {
  objects?: Array<{ id: string; name: string }>;
  users?: Array<{ id: string; displayName: string }>;
}): EntityManager & { find: ReturnType<typeof vi.fn> } {
  const find = vi.fn((entity: { name?: string }) => {
    if (entity?.name === 'GeoObject') return Promise.resolve(rows.objects ?? []);
    return Promise.resolve(rows.users ?? []);
  });

  return { find } as unknown as EntityManager & {
    find: ReturnType<typeof vi.fn>;
  };
}

describe('extractMentionIds', () => {
  it('собирает объекты и людей без повторов', () => {
    expect(
      extractMentionIds([
        'Идём на [[object:716]] с [[user:' + ANNA + ']]',
        'Снова [[object:716]]',
      ]),
    ).toEqual({ objectIds: ['716'], userIds: [ANNA] });
  });

  it('не пускает в запрос мусорный id', () => {
    expect(
      extractMentionIds([
        '[[object:abc]] [[object:99999999999999999999]] [[user:u-1]]',
      ]),
    ).toEqual({ objectIds: [], userIds: [] });
  });

  it('понимает uuid в верхнем регистре и пробелы внутри токена', () => {
    expect(
      extractMentionIds([
        `[[user:${ANNA.toUpperCase()}]] [[object: 716 ]]`,
      ]),
    ).toEqual({ objectIds: ['716'], userIds: [ANNA] });
  });
});

describe('humanizeMentions', () => {
  const names = new Map([
    ['object:716', 'Витязь'],
    [`user:${ANNA}`, 'Анна'],
  ]);

  it('заменяет токены именами', () => {
    expect(
      humanizeMentions(`Идём на [[object:716]] с [[user:${ANNA}]]`, names),
    ).toBe('Идём на Витязь с Анна');
  });

  it('ненайденное имя подписывает так же, как редактор переписки', () => {
    expect(humanizeMentions('[[object:999]] и [[user:u-1]]', names)).toBe(
      'объект 999 и участник u-1',
    );
  });

  it('не трогает обычный текст и обрезанный токен', () => {
    expect(humanizeMentions('Витязь и Анна', names)).toBe('Витязь и Анна');
    expect(humanizeMentions('начало [[object:71', names)).toBe(
      'начало [[object:71',
    );
  });
});

describe('MentionPreview', () => {
  it('спрашивает имена одним запросом на вид и запоминает их', async () => {
    const manager = fakeManager({
      objects: [{ id: '716', name: 'Витязь' }],
      users: [{ id: ANNA, displayName: 'Анна' }],
    });
    const preview = new MentionPreview();

    await preview.resolve(manager, [
      `Смотри [[object:716]] и [[user:${ANNA}]]`,
    ]);

    expect(manager.find).toHaveBeenCalledTimes(2);
    expect(preview.render('[[object:716]] и [[user:' + ANNA + ']]')).toBe(
      'Витязь и Анна',
    );

    await preview.resolve(manager, ['[[object:716]] снова']);
    expect(manager.find).toHaveBeenCalledTimes(2);
  });

  it('не ходит в базу, если упоминаний нет', async () => {
    const manager = fakeManager({});
    const preview = new MentionPreview();

    await preview.resolve(manager, ['обычный текст', null, undefined]);

    expect(manager.find).not.toHaveBeenCalled();
    expect(preview.render('обычный текст')).toBe('обычный текст');
  });

  it('запоминает и ненайденные id, чтобы не спрашивать их снова', async () => {
    const manager = fakeManager({ objects: [], users: [] });
    const preview = new MentionPreview();

    await preview.resolve(manager, ['[[object:999]]']);
    expect(preview.render('[[object:999]]')).toBe('объект 999');

    await preview.resolve(manager, ['[[object:999]]']);
    expect(manager.find).toHaveBeenCalledTimes(1);
  });
});
