import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../config/config.module';
import { entityList } from './data-source';

@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        type: 'postgres' as const,
        url: config.get('DATABASE_URL'),
        entities: entityList,
        synchronize: false,
        migrationsRun: false,
        autoLoadEntities: false,
        uuidExtension: 'pgcrypto' as const,
        logging: config.isProduction ? (['error'] as const) : (['error', 'warn'] as const),
        extra: {
          max: 10,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 10_000,
          application_name: 'vpi-api',
        },
      }),
    }),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
