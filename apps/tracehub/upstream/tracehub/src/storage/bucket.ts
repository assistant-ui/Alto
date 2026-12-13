// A copy of assistant-ui/tracehub tracehub/src/storage/bucket.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
// What trace storage needs of a bucket: R2 in the Worker, any store with
// keys and prefixes elsewhere.
export interface BucketObjectMeta {
  key: string;
}

export interface BucketObject extends BucketObjectMeta {
  text(): Promise<string>;
}

export interface Bucket {
  put(key: string, value: string): Promise<unknown>;
  get(key: string): Promise<BucketObject | null>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{
    objects: BucketObjectMeta[];
    truncated: boolean;
    cursor?: string | undefined;
  }>;
}

export async function readJson<T>(
  bucket: Bucket,
  key: string,
): Promise<T | undefined> {
  const object = await bucket.get(key);
  return object ? (JSON.parse(await object.text()) as T) : undefined;
}

export async function listKeys(
  bucket: Bucket,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
    keys.push(...page.objects.map(({ key }) => key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}
