export interface StoredObject {
  key: string;
  url: string;
  size: number;
  contentType: string;
}

export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl?: string;
}

export abstract class ObjectStorage {
  abstract put(input: PutObjectInput): Promise<StoredObject>;
  abstract delete(key: string): Promise<void>;
  abstract publicUrl(key: string): string;
  abstract ensureBucket(): Promise<void>;
}
