import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class SuggestQueryDto {
  @ApiPropertyOptional({
    description: 'Partial query text for type-ahead suggestions',
    example: 'inv',
  })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({
    description: 'Maximum number of suggestions to return',
    default: 5,
    minimum: 1,
    maximum: 10,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number = 5;
}
