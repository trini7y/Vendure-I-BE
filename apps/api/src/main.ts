import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { BullRegistrar } from '@nestjs/bullmq';
import { AppModule } from './app.module';
import { AppConfig } from './config/config.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get(AppConfig);

  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  server.set('trust proxy', config.get('TRUST_PROXY'));
  app.use(securityHeaders(config.isProduction));
  app.use(cookieParser());
  app.setGlobalPrefix(config.get('API_GLOBAL_PREFIX'));
  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.enableCors({
    origin: config.get('CORS_ORIGINS'),
    credentials: true,
  });

  app.get(BullRegistrar).register();

  const port = config.get('API_PORT');
  await app.listen(port);

  new Logger('Bootstrap').log(
    `VPI API listening on http://localhost:${port}/${config.get('API_GLOBAL_PREFIX')}`,
  );
}

function securityHeaders(isProduction: boolean) {
  return (_request: Request, response: Response, next: NextFunction): void => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (isProduction) {
      response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

void bootstrap();
