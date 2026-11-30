import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class SearchQueryDto {
  @ApiProperty({
    description: 'Full-text search query term',
    example: 'invoice',
    required: false,
  })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({
    description: 'One-based page number',
    default: 1,
    minimum: 1,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Maximum number of items per page (US-07 contract)',
    default: 20,
    minimum: 1,
    maximum: 100,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;

  @ApiPropertyOptional({
    description: 'Alias for pageSize (backward compatibility)',
    default: 10,
    minimum: 1,
    maximum: 100,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Filter by correspondent identifier',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  correspondentId?: number;

  @ApiPropertyOptional({
    description: 'Filter by document type identifier',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  documentTypeId?: number;

  @ApiPropertyOptional({
    description: 'Filter by multiple tag identifiers',
    example: [1, 2],
    type: [Number],
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value == null) return undefined;
    const array = Array.isArray(value) ? value : [value];
    return array.map((item) =>
      typeof item === 'string' && item.trim() === '' ? NaN : Number(item),
    );
  })
  @IsArray()
  @IsInt({ each: true })
  tagIds?: number[];

  @ApiPropertyOptional({
    description: 'Filter by single tag identifier (compatibility)',
    example: 2,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tagId?: number;

  @ApiPropertyOptional({
    description: 'Filter documents created on or after this ISO date (YYYY-MM-DD)',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsString()
  createdAfter?: string;

  @ApiPropertyOptional({
    description: 'Filter documents created on or before this ISO date (YYYY-MM-DD)',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsString()
  createdBefore?: string;

  @ApiPropertyOptional({
    description: 'Alias for createdAfter (compatibility)',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({
    description: 'Alias for createdBefore (compatibility)',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({
    description: 'Ordering strategy',
    enum: ['relevance', 'created', 'title'],
    default: 'relevance',
  })
  @IsOptional()
  @IsString()
  ordering?: 'relevance' | 'created' | 'title' = 'relevance';
}
