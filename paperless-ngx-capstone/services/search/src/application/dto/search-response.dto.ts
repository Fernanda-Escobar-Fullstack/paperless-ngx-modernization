import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class DocumentHitDto {
  @ApiProperty({ example: 1, description: 'Unique document identifier' })
  documentId: number;

  @ApiProperty({
    example: 'Vendor Cloud Hosting Invoice January',
    description: 'Document title',
  })
  title: string;

  @ApiPropertyOptional({
    example: 'Invoice for infrastructure cloud hosting and compute services rendered.',
    description: 'Extracted text snippet matching query',
  })
  snippet?: string;

  @ApiProperty({
    example: 1.0,
    description: 'Relevance score computed by search engine',
  })
  score: number;

  @ApiPropertyOptional({
    example: 'Vendor Inc',
    nullable: true,
    description: 'Correspondent name',
  })
  correspondent?: string | null;

  @ApiPropertyOptional({
    example: 'Invoice',
    nullable: true,
    description: 'Document type name',
  })
  documentType?: string | null;

  @ApiPropertyOptional({
    example: ['hosting', 'cloud'],
    type: [String],
    description: 'Document tags',
  })
  tags?: string[];

  @ApiPropertyOptional({
    example: '2026-01-15T00:00:00Z',
    nullable: true,
    description: 'Document creation timestamp',
  })
  createdAt?: string | null;

  @ApiProperty({
    example: '2026-01-15T12:00:00Z',
    description: 'Last update timestamp',
  })
  updatedAt: string;

  @ApiPropertyOptional({
    example: 1,
    nullable: true,
    description: 'Correspondent identifier',
  })
  correspondentId?: number | null;

  @ApiPropertyOptional({
    example: 1,
    nullable: true,
    description: 'Document type identifier',
  })
  documentTypeId?: number | null;

  @ApiPropertyOptional({
    example: [1, 2],
    type: [Number],
    description: 'Array of associated tag identifiers',
  })
  tagIds?: number[];

  @ApiPropertyOptional({
    example: '2026-01-15',
    nullable: true,
    description: 'Canonical creation date',
  })
  created?: string | null;

  // Compatibility fields
  @ApiPropertyOptional({
    example: 'Invoice for infrastructure cloud hosting...',
    description: 'Full document content',
  })
  content?: string;

  @ApiPropertyOptional({
    example: { content: ['<em>Invoice</em> payment confirmed'] },
    description: 'Text snippets with query term highlights',
  })
  highlights?: Record<string, string[]>;
}

export class PaginationMetaDto {
  @ApiProperty({ example: 1, description: 'Current page number' })
  page: number;

  @ApiProperty({ example: 20, description: 'Items per page (US-07 contract)' })
  pageSize: number;

  @ApiProperty({
    example: 75,
    description: 'Total number of matching documents (US-07 contract)',
  })
  totalItems: number;

  @ApiProperty({ example: 4, description: 'Total number of pages available' })
  totalPages: number;

  @ApiPropertyOptional({
    example: 20,
    description: 'Alias for pageSize (backward compatibility)',
  })
  limit?: number;

  @ApiPropertyOptional({
    example: 75,
    description: 'Alias for totalItems (backward compatibility)',
  })
  total?: number;
}

export class SearchResponseDto {
  @ApiProperty({
    type: [DocumentHitDto],
    description: 'List of matching document search hits',
  })
  items: DocumentHitDto[];

  @ApiProperty({
    type: PaginationMetaDto,
    description: 'Pagination metadata',
  })
  pagination: PaginationMetaDto;
}
