import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * Ручная отметка «я здесь был» (04.12.2026).
 *
 * Заказчик: дату можно не помнить вовсе, помнить только год, год и месяц
 * или полную дату. Поэтому в запросе не `date`, а три необязательных числа:
 * все пустые — «дату не помнит».
 *
 * Согласованность (месяц без года невозможен, день без месяца) проверяет
 * сервис: `class-validator` не умеет условных правил без своих декораторов,
 * а сообщения должны быть человеческими. Здесь — только диапазоны, чтобы
 * мусор вроде `month=25` отсекался до обращения к базе.
 */
export class ObjectVisitDto {
  @ApiProperty({
    description: 'Год посещения; пусто — дату не помнит',
    example: 2024,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsInt({ message: 'Год должен быть целым числом' })
  @Min(1900, { message: 'Год — от 1900' })
  @Max(2100, { message: 'Год — до 2100' })
  year?: number | null;

  @ApiProperty({
    description: 'Месяц 1–12; только вместе с годом',
    example: 7,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsInt({ message: 'Месяц должен быть целым числом' })
  @Min(1, { message: 'Месяц — от 1 до 12' })
  @Max(12, { message: 'Месяц — от 1 до 12' })
  month?: number | null;

  @ApiProperty({
    description: 'День 1–31; только вместе с месяцем',
    example: 14,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsInt({ message: 'День должен быть целым числом' })
  @Min(1, { message: 'День — от 1 до 31' })
  @Max(31, { message: 'День — от 1 до 31' })
  day?: number | null;
}
