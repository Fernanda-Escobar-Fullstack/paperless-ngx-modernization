import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class CloudEventDto<T = Record<string, unknown>> {
  @ApiProperty({
    example: '1.0',
    description: 'CNCF CloudEvents specification version',
  })
  @IsString()
  @IsNotEmpty()
  specversion: string;

  @ApiProperty({
    example: 'org.paperless-ngx.ocr.job.completed.v1',
    description: 'CloudEvent type identifier',
  })
  @IsString()
  @IsNotEmpty()
  type: string;

  @ApiProperty({
    example: '/services/ocr',
    description: 'Source system URI identifying event producer',
  })
  @IsString()
  @IsNotEmpty()
  source: string;

  @ApiProperty({
    example: 'evt_a2489c65-21d4-4bb2-9b2f-77de6134b123',
    description: 'Unique event identifier',
  })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({
    example: '2026-10-12T19:50:18Z',
    description: 'Event timestamp in ISO 8601 format',
  })
  @IsString()
  @IsNotEmpty()
  time: string;

  @ApiPropertyOptional({
    example: 'application/json',
    description: 'Content type of the event data payload',
  })
  @IsOptional()
  @IsString()
  datacontenttype?: string;

  @ApiPropertyOptional({
    example: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    description: 'W3C distributed trace context header',
  })
  @IsOptional()
  @IsString()
  traceparent?: string;

  @ApiProperty({
    description: 'Event domain payload',
  })
  @IsObject()
  @IsNotEmpty()
  data: T;
}
