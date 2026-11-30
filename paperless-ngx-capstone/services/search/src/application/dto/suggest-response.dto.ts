import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SuggestionItemDto {
  @ApiProperty({
    example: 'invoice',
    description: 'Suggested term or completion text',
  })
  text: string;

  @ApiProperty({
    example: 1.0,
    description: 'Suggestion relevance or frequency score',
  })
  score: number;

  @ApiProperty({
    example: 'title',
    enum: ['title', 'correspondent', 'tag', 'documentType', 'keyword'],
    description: 'Category or source of the suggestion (US-07 contract)',
  })
  type: string;

  @ApiPropertyOptional({
    example: 'title',
    description: 'Alias for type (backward compatibility)',
  })
  kind?: string;
}

export class SuggestResponseDto {
  @ApiProperty({
    type: [SuggestionItemDto],
    description: 'List of suggestions matching query prefix',
  })
  items: SuggestionItemDto[];
}
