import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import Redis from 'ioredis';
import type { Request, Response } from 'express';
import { AppConfig } from '../../config/config.module';
import { clientIp } from './client-ip';

export const RATE_LIMIT_KEY = 'vpi:rateLimit';

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export const RateLimit = (limit: number, windowMs: number) =>
  SetMetadata(RATE_LIMIT_KEY, { limit, windowMs } satisfies RateLimitOptions);

interface Hit {
  count: number;
  resetInMs: number;
}

const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

const MAX_LOCAL_KEYS = 50_000;

@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RateLimitGuard.name);
  private readonly local = new Map<string, { count: number; resetAt: number }>();
  private redis?: Redis;
  private lastRedisWarning = 0;

  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.config.get('NODE_ENV') === 'test') return true;

    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!options) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const key = `vpi:rl:${context.getClass().name}.${context.getHandler().name}:${clientIp(request, this.config.get('CLIENT_IP_FORWARDING_KEY'))}`;

    const hit = await this.increment(key, options.windowMs);

    if (hit.count > options.limit) {
      response.setHeader('Retry-After', Math.max(1, Math.ceil(hit.resetInMs / 1000)).toString());
      throw new HttpException(
        'Too many requests, please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  onModuleInit(): void {
    if (this.config.get('NODE_ENV') !== 'test') this.client();
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }

  private async increment(key: string, windowMs: number): Promise<Hit> {
    try {
      const [count, ttl] = (await this.client().eval(INCREMENT_SCRIPT, 1, key, windowMs)) as [
        number,
        number,
      ];
      return { count, resetInMs: ttl };
    } catch (error) {
      this.warnRedisUnavailable(error);
      return this.incrementLocally(key, windowMs);
    }
  }

  private client(): Redis {
    if (!this.redis) {
      this.redis = new Redis(this.config.get('REDIS_URL'), {
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        connectTimeout: 2_000,
      });
      this.redis.on('error', (error) => this.warnRedisUnavailable(error));
    }
    return this.redis;
  }

  private incrementLocally(key: string, windowMs: number): Hit {
    const now = Date.now();
    let bucket = this.local.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (this.local.size >= MAX_LOCAL_KEYS) {
        for (const [k, b] of this.local) if (b.resetAt <= now) this.local.delete(k);
        if (this.local.size >= MAX_LOCAL_KEYS) this.local.clear();
      }
      bucket = { count: 0, resetAt: now + windowMs };
      this.local.set(key, bucket);
    }

    bucket.count += 1;
    return { count: bucket.count, resetInMs: bucket.resetAt - now };
  }

  private warnRedisUnavailable(error: unknown): void {
    const now = Date.now();
    if (now - this.lastRedisWarning < 60_000) return;
    this.lastRedisWarning = now;
    this.logger.warn(
      `Rate limiting fell back to in-process counters: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
