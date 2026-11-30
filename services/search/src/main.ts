import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ProblemDetailsExceptionFilter } from './presentation/filters/problem-details-exception.filter';
import { LoggingInterceptor } from './presentation/interceptors/logging.interceptor';
import { CorrelationContextService } from './infrastructure/logging/correlation-context.service';
import { metricsRegistry } from './infrastructure/metrics/metrics.registry';
import { requestMetricsMiddleware } from './infrastructure/metrics/request-metrics.middleware';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, {
    logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }),
  });

  app.enableShutdownHooks();
  app.use(requestMetricsMiddleware);
  app.getHttpAdapter().get('/metrics', async (_request, response) => {
    response.setHeader('Content-Type', metricsRegistry.contentType);
    response.end(await metricsRegistry.metrics());
  });

  const correlationContext = app.get(CorrelationContextService);
  app.useGlobalInterceptors(new LoggingInterceptor(correlationContext));

  const configService = app.get(ConfigService);
  const port = configService.get<number>('port') || 3001;
  const apiPrefix = configService.get<string>('apiPrefix') || 'api/v1';

  // Exclude health, US-07 contract routes, and docs from global api prefix
  app.setGlobalPrefix(apiPrefix, {
    exclude: [
      'health',
      'health/{*path}',
      'metrics',
      'v1/{*path}',
      'docs',
      'docs/{*path}',
      'api/docs',
      'api/docs/{*path}',
    ],
  });

  // Global RFC 7807 / RFC 9457 Problem Details Exception Filter
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());

  // OpenAPI / Swagger Documentation Setup (aligned with US-07 Contract)
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Paperless Search Service API')
    .setDescription(
      'Search and index-management API for Paperless-ngx documents compliant with US-07 OpenAPI contract and Clean Architecture.',
    )
    .setVersion('1.0.0')
    .addTag('Search', 'Document search and filtering operations')
    .addTag('Suggestions', 'Type-ahead search suggestions and autocompletion')
    .addTag('Similar Documents', 'Content-based similar document discovery')
    .addTag('Index Management', 'Internal document index ingestion and management')
    .addTag('Events', 'Asynchronous document processing events (CNCF CloudEvents 1.0)')
    .addTag('Operations', 'Service health check and telemetry operations')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Keycloak JWT Bearer Token with aud: search-api and role: search:read',
      },
      'bearerAuth',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);
  SwaggerModule.setup(`${apiPrefix}/docs`, app, document);

  await app.listen(port);
  logger.log(`Search microservice is running on: http://localhost:${port}`);
  logger.log(`Health check available at: http://localhost:${port}/health`);
  logger.log(
    `Swagger documentation available at: http://localhost:${port}/docs`,
  );
}

bootstrap().catch((err) => {
  const logger = new Logger('Bootstrap');
  logger.error('Failed to start search microservice', err);
  process.exit(1);
});
