import { ApiProperty } from '@nestjs/swagger';

/**
 * Сообщение админке о новом объекте сайта (04.12.2026).
 *
 * Не путать с уведомлениями походов: это не карточка в правой панели,
 * а список «на сайте появилось, у нас нет». Пишет его cron-скрипт
 * `nature-watch.mjs`, читает админка.
 */
export class ObjectSiteNewsItemDto {
  @ApiProperty({ description: 'Id строки', example: '12' })
  id: string;

  @ApiProperty({ description: 'Имя объекта на сайте', example: 'Пик Новый' })
  name: string;

  @ApiProperty({ description: 'Тип объекта', example: 'вершина' })
  type: string;

  @ApiProperty({ description: 'Код района сайта', example: 'munku' })
  region: string;

  @ApiProperty({
    description: 'Страница объекта на сайте',
    example: 'https://nature.baikal.ru/obj.shtml?obj=peak&id=new_peak',
  })
  url: string;

  @ApiProperty({ description: 'Когда объект впервые увидели' })
  firstSeenAt: string;

  @ApiProperty({ description: 'Когда объект видели в последний раз' })
  lastSeenAt: string;
}

export class ObjectSiteNewsListDto {
  @ApiProperty({ description: 'Непросмотренные новые объекты', type: [ObjectSiteNewsItemDto] })
  items: ObjectSiteNewsItemDto[];

  @ApiProperty({ description: 'Сколько всего непросмотренных', example: 3 })
  total: number;
}
