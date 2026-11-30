import {
  Environment,
  EnvironmentVariables,
  loadEnvironmentConfig,
  validateEnvironmentConfig,
} from './environment.config';

describe('EnvironmentConfig & Startup Validation (US-11.6)', () => {
  const baseValidEnv: Record<string, unknown> = {
    NODE_ENV: 'development',
    PORT: '3001',
    SERVICE_NAME: 'search-microservice',
    API_PREFIX: 'api/v1',
    ELASTICSEARCH_INDEX: 'codeforce-db-poc-documents',
    REDIS_URL: 'redis://localhost:6379',
    REDIS_MAX_RETRIES: '3',
  };

  it('validates and parses a valid environment configuration', () => {
    const config = validateEnvironmentConfig(baseValidEnv);

    expect(config).toBeInstanceOf(EnvironmentVariables);
    expect(config.NODE_ENV).toBe(Environment.Development);
    expect(config.PORT).toBe(3001);
    expect(config.SERVICE_NAME).toBe('search-microservice');
    expect(config.API_PREFIX).toBe('api/v1');
    expect(config.REDIS_MAX_RETRIES).toBe(3);
  });

  it('verifies sensitive configuration values are NOT hardcoded', () => {
    const config = validateEnvironmentConfig(baseValidEnv);

    // ELASTICSEARCH_PASSWORD must default to undefined, never a hardcoded secret
    expect(config.ELASTICSEARCH_PASSWORD).toBeUndefined();
  });

  it('throws descriptive Error if PORT is not a number', () => {
    const invalidEnv = { ...baseValidEnv, PORT: 'not-a-number' };

    expect(() => validateEnvironmentConfig(invalidEnv)).toThrow(
      /Configuration validation failed at startup/i,
    );
    expect(() => validateEnvironmentConfig(invalidEnv)).toThrow(
      /PORT must be an integer/i,
    );
  });

  it('throws descriptive Error if PORT is out of range (< 1 or > 65535)', () => {
    expect(() =>
      validateEnvironmentConfig({ ...baseValidEnv, PORT: '0' }),
    ).toThrow(/PORT must be greater than or equal to 1/i);

    expect(() =>
      validateEnvironmentConfig({ ...baseValidEnv, PORT: '70000' }),
    ).toThrow(/PORT must be less than or equal to 65535/i);
  });

  it('throws descriptive Error if NODE_ENV is not an allowed enum', () => {
    const invalidEnv = { ...baseValidEnv, NODE_ENV: 'invalid-env' };

    expect(() => validateEnvironmentConfig(invalidEnv)).toThrow(
      /NODE_ENV must be one of: development, production, test, staging/i,
    );
  });

  it('throws descriptive Error if REDIS_MAX_RETRIES is out of bounds', () => {
    expect(() =>
      validateEnvironmentConfig({ ...baseValidEnv, REDIS_MAX_RETRIES: '0' }),
    ).toThrow(/REDIS_MAX_RETRIES must be at least 1/i);

    expect(() =>
      validateEnvironmentConfig({ ...baseValidEnv, REDIS_MAX_RETRIES: '20' }),
    ).toThrow(/REDIS_MAX_RETRIES must not exceed 10/i);
  });

  it('throws descriptive Error if required string config like SERVICE_NAME is empty', () => {
    expect(() =>
      validateEnvironmentConfig({ ...baseValidEnv, SERVICE_NAME: '' }),
    ).toThrow(/SERVICE_NAME must not be empty/i);
  });

  it('loadEnvironmentConfig loads and returns normalized config dictionary', () => {
    const config = loadEnvironmentConfig();

    expect(config).toHaveProperty('nodeEnv');
    expect(config).toHaveProperty('port');
    expect(config).toHaveProperty('serviceName');
    expect(config).toHaveProperty('apiPrefix');
    expect(config).toHaveProperty('redisUrl');
    expect(config).toHaveProperty('redisMaxRetries');
    expect(typeof config.port).toBe('number');
  });
});

