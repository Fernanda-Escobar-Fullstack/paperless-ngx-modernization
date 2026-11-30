import 'reflect-metadata';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator';

export enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
  Staging = 'staging',
}

export class EnvironmentVariables {
  @IsEnum(Environment, {
    message:
      'NODE_ENV must be one of: development, production, test, staging',
  })
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @Type(() => Number)
  @IsInt({ message: 'PORT must be an integer' })
  @Min(1, { message: 'PORT must be greater than or equal to 1' })
  @Max(65535, { message: 'PORT must be less than or equal to 65535' })
  @IsOptional()
  PORT: number = 3001;

  @IsString()
  @IsNotEmpty({ message: 'SERVICE_NAME must not be empty' })
  SERVICE_NAME: string = 'search-microservice';

  @IsString()
  @IsNotEmpty({ message: 'API_PREFIX must not be empty' })
  API_PREFIX: string = 'api/v1';

  @IsOptional()
  @IsString()
  ELASTICSEARCH_NODE?: string;

  @IsString()
  @IsNotEmpty({ message: 'ELASTICSEARCH_INDEX must not be empty' })
  ELASTICSEARCH_INDEX: string = 'codeforce-db-poc-documents';

  @IsOptional()
  @IsString()
  ELASTICSEARCH_USERNAME?: string = 'elastic';

  /**
   * Sensitive password must NEVER have a hardcoded default value.
   */
  @IsOptional()
  @IsString()
  ELASTICSEARCH_PASSWORD?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  ELASTICSEARCH_REJECT_UNAUTHORIZED?: boolean = false;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  SEARCH_SEMANTIC_ENABLED: boolean = false;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  SEARCH_SEMANTIC_MIN_SIMILARITY: number = 0.82;

  @IsOptional()
  @IsString()
  SEARCH_EMBEDDING_MODEL: string = 'Xenova/multilingual-e5-small';

  @IsOptional()
  @IsString()
  SEARCH_MODEL_CACHE_DIR: string = '/home/node/.cache/huggingface';

  @IsString()
  @IsNotEmpty({ message: 'REDIS_URL must not be empty' })
  REDIS_URL: string = 'redis://localhost:6379';

  @IsString()
  @IsNotEmpty({ message: 'REDIS_STREAM_SEARCH must not be empty' })
  REDIS_STREAM_SEARCH: string = 'paperless.search.events';

  @IsString()
  @IsNotEmpty({ message: 'REDIS_STREAM_OCR must not be empty' })
  REDIS_STREAM_OCR: string = 'paperless.ocr.jobs';

  @IsString()
  @IsNotEmpty({ message: 'REDIS_STREAM_DLQ must not be empty' })
  REDIS_STREAM_DLQ: string = 'paperless.dead-letter-queue';

  @IsString()
  @IsNotEmpty({ message: 'REDIS_CONSUMER_GROUP must not be empty' })
  REDIS_CONSUMER_GROUP: string = 'search-indexers-v2';

  @IsOptional()
  @IsString()
  REDIS_CONSUMER_NAME?: string;

  @Type(() => Number)
  @IsInt({ message: 'REDIS_MAX_RETRIES must be an integer' })
  @Min(1, { message: 'REDIS_MAX_RETRIES must be at least 1' })
  @Max(10, { message: 'REDIS_MAX_RETRIES must not exceed 10' })
  @IsOptional()
  REDIS_MAX_RETRIES: number = 3;

  @IsOptional()
  @IsString()
  LOG_LEVEL?: string = 'info';
}

export interface EnvironmentConfig {
  nodeEnv: string;
  port: number;
  serviceName: string;
  apiPrefix: string;
  elasticsearchNode?: string;
  elasticsearchIndex: string;
  elasticsearchUsername?: string;
  elasticsearchPassword?: string;
  elasticsearchRejectUnauthorized?: boolean;
  searchSemanticEnabled: boolean;
  searchSemanticMinSimilarity: number;
  searchEmbeddingModel: string;
  searchModelCacheDir: string;
  redisUrl: string;
  redisStreamSearch: string;
  redisStreamOcr: string;
  redisStreamDlq: string;
  redisConsumerGroup: string;
  redisConsumerName: string;
  redisMaxRetries: number;
  logLevel: string;
}

export const validateEnvironmentConfig = (
  config: Record<string, unknown>,
): EnvironmentVariables => {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const errorDetails = errors
      .map((err) => {
        const constraints = Object.values(err.constraints || {}).join(', ');
        return `Property "${err.property}" failed validation: [${constraints}]. Current value: ${JSON.stringify(err.value)}`;
      })
      .join('\n');

    throw new Error(
      `Configuration validation failed at startup:\n${errorDetails}`,
    );
  }

  return validatedConfig;
};

export const loadEnvironmentConfig = (): EnvironmentConfig => {
  const validated = validateEnvironmentConfig(process.env);

  return {
    nodeEnv: validated.NODE_ENV,
    port: validated.PORT,
    serviceName: validated.SERVICE_NAME,
    apiPrefix: validated.API_PREFIX,
    elasticsearchNode:
      validated.ELASTICSEARCH_NODE || process.env.ELASTICSEARCH_URL,
    elasticsearchIndex: validated.ELASTICSEARCH_INDEX,
    elasticsearchUsername: validated.ELASTICSEARCH_USERNAME,
    elasticsearchPassword: validated.ELASTICSEARCH_PASSWORD,
    elasticsearchRejectUnauthorized:
      validated.ELASTICSEARCH_REJECT_UNAUTHORIZED,
    searchSemanticEnabled: validated.SEARCH_SEMANTIC_ENABLED,
    searchSemanticMinSimilarity: validated.SEARCH_SEMANTIC_MIN_SIMILARITY,
    searchEmbeddingModel: validated.SEARCH_EMBEDDING_MODEL,
    searchModelCacheDir: validated.SEARCH_MODEL_CACHE_DIR,
    redisUrl: validated.REDIS_URL,
    redisStreamSearch: validated.REDIS_STREAM_SEARCH,
    redisStreamOcr: validated.REDIS_STREAM_OCR,
    redisStreamDlq: validated.REDIS_STREAM_DLQ,
    redisConsumerGroup: validated.REDIS_CONSUMER_GROUP,
    redisConsumerName:
      validated.REDIS_CONSUMER_NAME || `search-worker-${process.pid}`,
    redisMaxRetries: validated.REDIS_MAX_RETRIES,
    logLevel: validated.LOG_LEVEL || 'info',
  };
};
