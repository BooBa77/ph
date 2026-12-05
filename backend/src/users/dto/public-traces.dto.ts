import { ApiProperty } from '@nestjs/swagger';

/**
 * «Следы» — объекты, где человек был (05.12.2026).
 *
 * Заказчик: в «Достижениях», ниже активности, — сворачиваемая секция
 * «Следы»: объекты из завершённых походов (цель и маршрут) и ручных отметок
 * «я здесь был», сгруппированные по району и типу. Строка — ссылка на
 * карточку объекта и дата посещения в скобках.
 *
 * Почему плоские поля дат, а не готовая строка: формат «12.06.2026»,
 * «июль 2012» и «12.06.2026 - 15.06.2026» — дело интерфейса, как у
 * «бывалых» на карточке объекта. Сервер отдаёт факт, клиент его рисует;
 * иначе смена формата потребовала бы правки запроса.
 */
export class PublicTraceObjectDto {
  @ApiProperty({ example: '1774', description: 'ID объекта для ссылки' })
  id: string;

  @ApiProperty({ example: 'Мунку-Сардык' })
  name: string;

  @ApiProperty({ example: 'вершина' })
  type: string;

  @ApiProperty({
    enum: ['trip', 'manual'],
    description: 'Откуда посещение: завершённый поход или отметка «я здесь был»',
  })
  source: 'trip' | 'manual';

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Начало похода — только для `source: trip`',
  })
  startsAt: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Конец похода — только для `source: trip`',
  })
  endsAt: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Год ручной отметки — только для `source: manual`',
  })
  visitYear: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Месяц ручной отметки, если человек его помнит',
  })
  visitMonth: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'День ручной отметки, если человек его помнит',
  })
  visitDay: number | null;
}

/** Объекты одного типа внутри района. */
export class PublicTraceTypeDto {
  @ApiProperty({ example: 'вершина' })
  type: string;

  @ApiProperty({ type: [PublicTraceObjectDto] })
  objects: PublicTraceObjectDto[];
}

/** Район со своими типами: район — верхняя группа «Следов». */
export class PublicTraceDistrictDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ID района; null — у объекта район не указан',
  })
  id: string | null;

  @ApiProperty({ example: 'Мунку-Сардык' })
  name: string;

  @ApiProperty({ description: 'Сколько объектов в районе', example: 2 })
  total: number;

  @ApiProperty({ type: [PublicTraceTypeDto] })
  types: PublicTraceTypeDto[];
}

/** Ответ: «Следы» целиком, уже сгруппированные. */
export class PublicTracesDto {
  @ApiProperty({ description: 'Сколько объектов всего', example: 2 })
  total: number;

  @ApiProperty({ type: [PublicTraceDistrictDto] })
  districts: PublicTraceDistrictDto[];
}
