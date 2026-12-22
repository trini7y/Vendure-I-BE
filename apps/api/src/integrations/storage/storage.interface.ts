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

export interface FetchedObject {
  body: Buffer;
  contentType: string;
}

export abstract class ObjectStorage {
  abstract put(input: PutObjectInput): Promise<StoredObject>;
  /** Reads an object with the server's own credentials, for files that are never public. Null when it is missing. */
  abstract get(key: string): Promise<FetchedObject | null>;
  abstract delete(key: string): Promise<void>;
  abstract publicUrl(key: string): string;
  abstract ensureBucket(): Promise<void>;
}
