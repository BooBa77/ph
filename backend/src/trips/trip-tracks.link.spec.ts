import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { buildTracksMapUrl, normalizeTrackUrl } from './trip-tracks.link';

/**
 * Ссылки треков похода (12.12.2026).
 *
 * Проверяем ровно то, что обещали заказчику: принимаются `http(s)` и только
 * домены nakarte, иначе `400` с понятным текстом; карта собирается из
 * одобренных треков одной ссылкой nakarte.
 */
describe('normalizeTrackUrl', () => {
  it('принимает http(s) на nakarte.me и tracks.nakarte.me', () => {
    expect(
      normalizeTrackUrl('https://nakarte.me/#m=13/51.5/103.6&nktl=abc_DEF'),
    ).toBe('https://nakarte.me/#m=13/51.5/103.6&nktl=abc_DEF');

    expect(
      normalizeTrackUrl('  http://tracks.nakarte.me/track/abc_DEF  '),
    ).toBe('http://tracks.nakarte.me/track/abc_DEF');
  });

  it('отклоняет ссылку без схемы и чужой домен', () => {
    expect(() => normalizeTrackUrl('nakarte.me/#m=13/51.5/103.6')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeTrackUrl('nakarte.me/#m=13/51.5/103.6')).toThrow(
      'Ссылка должна начинаться с http:// или https://',
    );

    expect(() =>
      normalizeTrackUrl('https://nakarte.me.evil.example/#nktl=x'),
    ).toThrow('Ссылка должна вести на nakarte.me или tracks.nakarte.me');

    expect(() => normalizeTrackUrl('https://example.com/#nktl=x')).toThrow(
      'Ссылка должна вести на nakarte.me или tracks.nakarte.me',
    );
  });

  it('отклоняет пустую ссылку и не-http(s) схемы', () => {
    expect(() => normalizeTrackUrl('   ')).toThrow('Ссылка на трек обязательна');
    expect(() => normalizeTrackUrl('javascript:alert(1)')).toThrow(
      'Ссылка должна начинаться с http:// или https://',
    );
  });

  it('отклоняет ссылку длиннее предела', () => {
    const long = `https://nakarte.me/#nktl=${'a'.repeat(2100)}`;
    expect(() => normalizeTrackUrl(long)).toThrow('не длиннее');
  });
});

describe('buildTracksMapUrl', () => {
  it('собирает все треки в один nktl, берёт положение последнего и сворачивает панели', () => {
    const url = buildTracksMapUrl([
      'https://nakarte.me/#m=12/51.5/103.6&nktl=first_KEY',
      'https://nakarte.me/#m=13/52.1/104.2&nktl=second_KEY',
    ]);

    // «Последний» — только что принятый трек: после принятия автор видит
    // именно его, а не первый в списке (12.12.2026).
    expect(url).toBe(
      'https://nakarte.me/#m=13/52.1/104.2&min=2/1/1/1&nktl=first_KEY/second_KEY',
    );
  });

  it('понимает ключ из пути tracks.nakarte.me и не дублирует его', () => {
    const url = buildTracksMapUrl([
      'https://tracks.nakarte.me/track/abc_DEF',
      'https://nakarte.me/#nktl=abc_DEF',
    ]);

    expect(url).toBe('https://nakarte.me/#min=2/1/1/1&nktl=abc_DEF');
  });

  it('без ключей карты нет', () => {
    expect(
      buildTracksMapUrl(['https://nakarte.me/#m=12/51.5/103.6']),
    ).toBeNull();
    expect(buildTracksMapUrl([])).toBeNull();
  });
});
