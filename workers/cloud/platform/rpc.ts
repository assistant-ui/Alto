import type { DurableObject, DurableObjectId, WorkerEntrypoint } from "cloudflare:workers";

type Worker = typeof import("../worker");
type Lifecycle = "alarm" | "webSocketMessage" | "webSocketClose" | "webSocketError";

// Keep async overloads. A synchronous method returns a promise on the stub.
type Remote<F> = F extends (...args: never[]) => Promise<unknown> ? F
  : F extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>>
  : never;

type Stub<T> = {
  [K in Exclude<keyof T, Lifecycle> as T[K] extends (...args: never[]) => unknown ? K : never]: Remote<T[K]>;
};

type Namespace<T> = {
  getByName(name: string): Stub<T>;
  idFromName(name: string): DurableObjectId;
  idFromString(id: string): DurableObjectId;
  get(id: DurableObjectId): Stub<T>;
};

type Binding<T> = T extends DurableObject ? Namespace<T>
  : T extends WorkerEntrypoint ? (options: { props: T["ctx"]["props"] }) => Stub<T>
  : never;

export type CloudExports = {
  [K in keyof Worker as Worker[K] extends { prototype: DurableObject | WorkerEntrypoint } ? K : never]:
    Worker[K] extends { prototype: infer T } ? Binding<T> : never;
};
