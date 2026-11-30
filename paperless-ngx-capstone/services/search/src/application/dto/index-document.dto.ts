import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class DocumentPermissionsDto {
  @ApiProperty({
    example: ['user-1', 'user-2'],
    description: 'Monolith user IDs authorized to view document',
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  viewUserIds: string[];

  @ApiProperty({
    example: ['group-accounting'],
    description: 'Monolith group IDs authorized to view document',
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  viewGroupIds: string[];
}

export class IndexDocumentDto {
  @ApiProperty({
    example: 1,
    minimum: 1,
    description: 'Monotonically increasing version maintained by the ACL synchronization ledger',
  })
  @IsInt()
  @Min(1)
  sourceVersion: number;

  @ApiProperty({
    example: 'Vendor Cloud Hosting Invoice January',
    maxLength: 2048,
    description: 'Document title',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  title: string;

  @ApiProperty({
    example: 'Invoice for infrastructure cloud hosting and compute services rendered.',
    description: 'UTF-8 document content (max 10 MiB)',
  })
  @IsString()
  content: string;

  @ApiProperty({
    example: '2026-02-18T12:00:00Z',
    description: 'ISO-8601 update timestamp',
  })
  @IsDateString()
  updatedAt: string;

  @ApiProperty({
    type: DocumentPermissionsDto,
    description: 'Access control permissions',
  })
  @ValidateNested()
  @Type(() => DocumentPermissionsDto)
  permissions: DocumentPermissionsDto;

  @ApiPropertyOptional({
    example: 'user-monolith-10',
    nullable: true,
    description: 'Opaque monolith user identifier for document owner',
  })
  @IsOptional()
  @IsString()
  ownerId?: string | null;

  @ApiPropertyOptional({
    example: { department: 'IT', category: 'Infrastructure' },
    description: 'Arbitrary custom metadata',
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 1,
    nullable: true,
    description: 'Correspondent identifier',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  correspondentId?: number | null;

  @ApiPropertyOptional({
    example: 2,
    nullable: true,
    description: 'Document type identifier',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  documentTypeId?: number | null;

  @ApiPropertyOptional({
    example: [1, 3],
    type: [Number],
    description: 'Array of tag identifiers',
  })
  @IsOptional()
  @IsArray()
  @Type(() => Number)
  tagIds?: number[];

  @ApiPropertyOptional({
    example: '2026-01-15',
    nullable: true,
    description: 'Canonical creation date (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsString()
  created?: string | null;
}

