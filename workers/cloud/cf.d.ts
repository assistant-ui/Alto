// The slice of the Workers runtime the cloud worker uses, typed loosely.
// (The repo's tsconfig has the DOM lib, which @cloudflare/workers-types
// conflicts with; wrangler bundles this file's imports itself.)
declare module "cloudflare:workers" {
  export interface SqlStorage {
    exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[]; one(): Record<string, unknown>; readonly rowsWritten: number };
    readonly databaseSize: number;
  }
  export interface DurableObjectStorage {
    kv: {
      get<T = unknown>(key: string): T | undefined;
      put(key: string, value: unknown): void;
      delete(key: string): boolean;
      list<T = unknown>(options?: { prefix?: string }): Iterable<[string, T]>;
    };
    sql: SqlStorage;
    transactionSync<T>(fn: () => T): T;
    setAlarm(at: number): Promise<void>;
    deleteAlarm(): Promise<void>;
    deleteAll(): Promise<void>;
    getAlarm(): Promise<number | null>;
    /** Once everything written so far is kept: what isn't yet, an abort drops. */
    sync(): Promise<void>;
    // Point-in-time recovery: 30 days back, not in local development.
    getCurrentBookmark(): Promise<string>;
    getBookmarkForTime(at: number | Date): Promise<string>;
    onNextSessionRestoreBookmark(bookmark: string): Promise<string>;
  }
  export interface FacetStub {
    fetch(request: Request): Promise<Response>;
    /** The rows since the last word that count for the file's date. Undefined: not counted yet, which is not "none". */
    __altoDatedSince(): Promise<number | undefined>;
    // RPC methods of the wrapped app class (wrap).
    [method: string]: any;
  }
  export interface DurableObjectId {
    toString(): string;
    equals(other: DurableObjectId): boolean;
  }
  export interface DurableObjectState {
    id: DurableObjectId;
    storage: DurableObjectStorage;
    exports: import("./platform/rpc").CloudExports;
    /** Resets this object: its calls end with `reason`, and the next one makes it anew. */
    abort(reason?: unknown): never;
    facets: {
      get(name: string, startup: () => Promise<{ class: unknown; id?: unknown }> | { class: unknown; id?: unknown }): FacetStub;
      abort(name: string, reason: unknown): void;
      delete(name: string): void;
    };
    acceptWebSocket(ws: WebSocket, tags?: string[]): void;
    getWebSockets(tag?: string): WebSocket[];
    getTags(ws: WebSocket): string[];
    setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void;
    getWebSocketAutoResponseTimestamp(ws: WebSocket): Date | null;
    waitUntil(p: Promise<unknown>): void;
    blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  }
  export class DurableObject<Env = unknown> {
    ctx: DurableObjectState;
    env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
  export interface ExecutionContext<Props = unknown> {
    props: Props;
    exports: import("./platform/rpc").CloudExports;
    waitUntil(p: Promise<unknown>): void;
  }
  export class WorkerEntrypoint<Env = unknown, Props = unknown> {
    ctx: ExecutionContext<Props>;
    env: Env;
    constructor(ctx: ExecutionContext<Props>, env: Env);
  }
}

interface WebSocket {
  /** What a hibernated socket of a Durable Object's keeps with it, 16 KB at most. */
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

interface WorkerLoader {
  get(id: string, code: () => Promise<unknown>): {
    getEntrypoint(name?: string | null, options?: unknown): any;
    getDurableObjectClass(name: string, options?: { props?: unknown }): unknown;
  };
}

interface ResponseInit {
  webSocket?: unknown;
}
interface Response {
  readonly webSocket?: unknown;
}

// Durable Object WebSockets (direct acceptance and hibernation).
declare const WebSocketPair: { new (): { 0: WebSocket; 1: WebSocket & { accept(): void } } };
declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}
