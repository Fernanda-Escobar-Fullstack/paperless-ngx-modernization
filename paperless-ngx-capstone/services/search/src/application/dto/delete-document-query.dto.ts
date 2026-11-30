import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class DeleteDocumentQueryDto {
  @ApiProperty({
    example: 2,
    minimum: 1,
    description:
      'Monotonically increasing canonical document version. Must be greater than current index version.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sourceVersion: number;
}

