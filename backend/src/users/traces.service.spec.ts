import { describe, expect, it, vi } from 'vitest';

import { groupTraceRows, TracesService, type TraceRow } from './traces.service';

/**
 * «Следы»: группировка и даты (05.12.2026).
 *
 * Сервис — запрос и упаковка. Формат строки («12.06.2026», «июль 2012»)
 * решает интерфейс, поэтому здесь проверяется только факт: район → тип →
 * объект, крайнее посещение и даты как они есть.
 */
function tripRow(overrides: Partial<TraceRow> = {}): TraceRow {
  return {
    objectId: '1774',
    name: 'Мунку-Сардык',
    type: 'вершина',
    districtId: '1760',
    districtName: 'Мунку-Сардык',
    source: 'trip',
    startsAt: new Date('2026-09-03T16:00:00.000Z'),
    endsAt: new Date('2026-09-07T16:00:00.000Z'),
    visitYear: null,
    visitMonth: null,
    visitDay: null,
    ...overrides,
  };
}

function manualRow(overrides: Partial<TraceRow> = {}): TraceRow {
  return tripRow({
    objectId: '102',
    name: 'Пик Черского',
    type: 'вершина',
    districtId: '1',
    districtName: 'Хамар-Дабан',
    source: 'manual',
    startsAt: null,
    endsAt: null,
    visitYear: 2026,
    visitMonth: 1,
    visitDay: null,
    ...overrides,
  });
}

describe('groupTraceRows', () => {
  it('собирает районы и типы в порядке строк, считает итоги', () => {
    const result = groupTraceRows([
      tripRow(),
      tripRow({
        objectId: '1818',
        name: 'Седло Мунку',
        type: 'перевал',
      }),
      manualRow(),
    ]);

    expect(result.total).toBe(3);
    expect(result.districts.map((district) => district.name)).toEqual([
      'Мунку-Сардык',
      'Хамар-Дабан',
    ]);

    const [munku, hamar] = result.districts;
    expect(munku!.total).toBe(2);
    expect(munku!.types.map((type) => type.type)).toEqual([
      'вершина',
      'перевал',
    ]);
    expect(munku!.types[0]!.objects[0]!.name).toBe('Мунку-Сардык');
    expect(hamar!.total).toBe(1);
  });

  it('объект без района — группа «Без района»', () => {
    const result = groupTraceRows([
      tripRow({ districtId: null, districtName: null }),
    ]);

    expect(result.districts).toHaveLength(1);
    expect(result.districts[0]!.id).toBeNull();
    expect(result.districts[0]!.name).toBe('Без района');
  });

  it('поход отдаёт даты похода, отметка — год и месяц', () => {
    const result = groupTraceRows([
      tripRow(),
      manualRow(),
    ]);

    const tripObject = result.districts[0]!.types[0]!.objects[0]!;
    expect(tripObject.source).toBe('trip');
    expect(tripObject.startsAt).toBe('2026-09-03T16:00:00.000Z');
    expect(tripObject.endsAt).toBe('2026-09-07T16:00:00.000Z');
    expect(tripObject.visitYear).toBeNull();

    const manualObject = result.districts[1]!.types[0]!.objects[0]!;
    expect(manualObject.source).toBe('manual');
    expect(manualObject.startsAt).toBeNull();
    expect(manualObject.visitYear).toBe(2026);
    expect(manualObject.visitMonth).toBe(1);
    expect(manualObject.visitDay).toBeNull();
  });
});

describe('TracesService', () => {
  it('передаёт смотрящего и человека, группирует объекты и добавляет ручные маршруты', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([tripRow()])
      .mockResolvedValueOnce([{ id: '31', name: 'Большая Байкальская Тропа' }]);
    const service = new TracesService({ query } as never);

    const result = await service.tracesOf('viewer-id', 'person-id');

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]![1]).toEqual(['viewer-id', 'person-id']);
    expect(query.mock.calls[1]![0]).toContain('FROM route_visits');
    expect(query.mock.calls[1]![1]).toEqual(['person-id']);
    expect(result.total).toBe(1);
    expect(result.districts[0]!.types[0]!.objects[0]!.id).toBe('1774');
    expect(result.routes).toEqual([
      { id: '31', name: 'Большая Байкальская Тропа' },
    ]);
  });
});
