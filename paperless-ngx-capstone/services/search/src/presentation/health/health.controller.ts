import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Optional,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../../application/interfaces/search-engine.port';

@ApiTags('Operations')
@Controller('health')
export class HealthController {
  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine?: SearchEnginePort,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Default health check' })
  @ApiOkResponse({ description: 'Service health check status' })
  check(): { status: string; service: string } {
    return {
      status: 'ok',
      service:
        this.configService.get<string>('serviceName') ||
        this.configService.get<string>('SERVICE_NAME') ||
        'search-microservice',
    };
  }

  @Get('live')
  @ApiOperation({
    operationId: 'getSearchLiveness',
    summary: 'Liveness probe (US-07 contract)',
  })
  @ApiOkResponse({ description: 'Process is alive.' })
  live(): { status: string; service: string; timestamp: string } {
    return {
      status: 'ok',
      service: 'search',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({
    operationId: 'getSearchReadiness',
    summary: 'Readiness probe (US-07 contract)',
  })
  @ApiOkResponse({ description: 'Service is ready.' })
  @ApiResponse({
    status: 503,
    description: 'Service is not ready; body follows the same health schema.',
  })
  async ready(@Res({ passthrough: true }) res?: Response): Promise<{
    status: string;
    service: string;
    timestamp: string;
    dependencies: Record<string, string>;
  }> {
    const isReady = this.searchEngine
      ? await this.searchEngine.isHealthy()
      : true;
    const esStatus = isReady ? 'ok' : 'unavailable';
    const overallStatus = isReady ? 'ok' : 'unavailable';

    if (!isReady && res) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status: overallStatus,
      service: 'search',
      timestamp: new Date().toISOString(),
      dependencies: {
        elasticsearch: esStatus,
      },
    };
  }
}
