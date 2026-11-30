import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { HealthController } from './health.controller';
import { SEARCH_ENGINE_PORT } from '../../application/interfaces/search-engine.port';

describe('HealthController', () => {
  let controller: HealthController;
  let mockSearchEngine: { isHealthy: jest.Mock };

  beforeEach(async () => {
    mockSearchEngine = {
      isHealthy: jest.fn().mockResolvedValue(true),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: string) => {
              if (key === 'serviceName' || key === 'SERVICE_NAME') {
                return 'search-microservice';
              }
              return defaultValue;
            }),
          },
        },
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return health status and service name', () => {
    const result = controller.check();
    expect(result).toEqual({
      status: 'ok',
      service: 'search-microservice',
    });
  });

  it('should return liveness status (US-07 contract)', () => {
    const result = controller.live();
    expect(result.status).toBe('ok');
    expect(result.service).toBe('search');
    expect(result.timestamp).toBeDefined();
  });

  it('should return readiness status ok when Elasticsearch is healthy', async () => {
    const result = await controller.ready();
    expect(result.status).toBe('ok');
    expect(result.service).toBe('search');
    expect(result.dependencies.elasticsearch).toBe('ok');
  });

  it('should return 503 and unavailable when Elasticsearch is unhealthy', async () => {
    mockSearchEngine.isHealthy.mockResolvedValueOnce(false);
    const mockRes = {
      status: jest.fn(),
    } as unknown as Response;

    const result = await controller.ready(mockRes);
    expect(result.status).toBe('unavailable');
    expect(result.dependencies.elasticsearch).toBe('unavailable');
    expect(mockRes.status).toHaveBeenCalledWith(503);
  });
});
