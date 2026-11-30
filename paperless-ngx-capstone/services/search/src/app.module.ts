import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  loadEnvironmentConfig,
  validateEnvironmentConfig,
} from './infrastructure/config/environment.config';
import { HealthModule } from './presentation/health/health.module';
import { SearchModule } from './presentation/modules/search.module';
import { CorrelationIdMiddleware } from './presentation/middleware/correlation-id.middleware';
import { CorrelationContextModule } from './infrastructure/logging/correlation-context.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [loadEnvironmentConfig],
      validate: validateEnvironmentConfig,
    }),
    CorrelationContextModule,
    HealthModule,
    SearchModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
