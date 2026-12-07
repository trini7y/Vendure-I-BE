import { Global, Module } from '@nestjs/common';
import { ObjectStorage } from './storage.interface';
import { S3StorageService } from './s3-storage.service';

@Global()
@Module({
  providers: [{ provide: ObjectStorage, useClass: S3StorageService }],
  exports: [ObjectStorage],
})
export class StorageModule {}
