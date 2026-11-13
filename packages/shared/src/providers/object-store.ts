export interface PresignedRequest {
  url: string;
  expiresAt: Date;
}

export interface ObjectHead {
  size: number;
  contentType?: string;
}

/** Private object storage (docs/architecture.md "Storage"). S3 implementation: `@storybook/shared/s3`. */
export interface ObjectStore {
  presignPut(
    key: string,
    contentType: string,
    maxBytes: number,
    ttlSeconds: number,
  ): Promise<PresignedRequest>;
  presignGet(key: string, ttlSeconds: number): Promise<PresignedRequest>;
  head(key: string): Promise<ObjectHead | null>;
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** In-memory store for tests and local dev without storage. */
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, { body: Uint8Array; contentType: string }>();

  async presignPut(key: string, _contentType: string, _maxBytes: number, ttlSeconds: number) {
    return { url: `memory://put/${key}`, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }
  async presignGet(key: string, ttlSeconds: number) {
    return { url: `memory://get/${key}`, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }
  async head(key: string) {
    const o = this.objects.get(key);
    return o ? { size: o.body.byteLength, contentType: o.contentType } : null;
  }
  async get(key: string) {
    return this.objects.get(key)?.body ?? null;
  }
  async put(key: string, body: Uint8Array, contentType: string) {
    this.objects.set(key, { body, contentType });
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}
