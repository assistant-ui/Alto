import type { ShellRequestName } from "../../../protocol/src/shell-requests.ts";
import type { AgentSession, DraftLog } from "./agents.ts";
import type { Capability, PermissionState } from "./capabilities.ts";
import type { Connection } from "./connections.ts";
import type { BrokerInfo } from "./dbat.ts";
import type { AppFile, FileIndex, FileUpload, IndexedFolder, Linkable, TrashedFile } from "./files.ts";
import type { UpdateCheck } from "./versions.ts";
import type { Hello } from "./hello.ts";

type PageFile = { file?: string };
type Target = { to?: string };
/** `id` and `type` are the message's own (shell-ask.ts ask): with either in its data, a request doesn't compile. */
type Shape = { data: object & { id?: never; type?: never }; reply: object };
/** An app's own code sends it, with shapes the shell alone knows. */
type Untyped = { untyped: true };
type ForEveryName<T extends Record<ShellRequestName, Shape | { ops: Record<string, Shape> } | { tell: true } | Untyped>> = T;

/**
 * What a frame sends with each request it asks Alto's shell (`data`) and what the shell answers (`reply`); one that
 * answers by its `op` has them under `ops`. A `tell` has no id and expects no reply.
 */
export type ShellRequestShapes = ForEveryName<{
  "alto:hello": { data: { acks?: true }; reply: Hello };
  "alto:data": { tell: true };
  "alto:answer": { tell: true };
  "alto:removed-done": { data: { ids: string[] }; reply: Record<string, never> };
  "alto:new-grain": { data: {}; reply: { file: string; kind: "local" | "cloud" } };
  "alto:open-grain": { data: { file: string }; reply: Record<string, never> };
  "alto:files-open": { data: { multiple: boolean; kind?: string }; reply: { ids: string[]; workspace?: string } };
  "alto:files-links": { data: { ask: boolean }; reply: { links: Linkable[] } };
  "alto:files-new": { data: { kind?: string }; reply: { actor: string } };
  "alto:files-save": { data: { name?: string }; reply: { name: string; folder: string } };
  "alto:files-list": { data: { folder?: string }; reply: { files: AppFile[] } };
  "alto:files-recent": { data: { limit?: number }; reply: { files: AppFile[] } };
  "alto:files-open-address": { data: { address: string }; reply: Record<string, never> };
  "alto:files-all": { data: {}; reply: FileIndex };
  "alto:files-open-in": { data: { key: string | FileUpload }; reply: object };
  "alto:open-web": { data: {}; reply: { open: boolean; url?: string } };
  "alto:install": { data: { did: string } | { bundle: ArrayBuffer }; reply: { app: { name: string; did: string } } };
  "alto:store-rows": Untyped;
  "alto:store-tools": Untyped;
  "alto:store-show": Untyped;
  "alto:store-menu": Untyped;
  "alto:store-page": Untyped;
  "alto:storage": { data: { bytes: number }; reply: { allowed: boolean; bytes: number } };
  "alto:files-close-open-web": { data: { key: string }; reply: Record<string, never> };
  "alto:files-do": {
    ops: {
      rename: { data: { key: string; name: string; from?: string }; reply: { title: string } };
      move: { data: { key: string; folder: string; from?: string }; reply: Record<string, never> };
      delete: { data: { key: string; from?: string }; reply: { kind: "trash" | "delete" | "remove" } };
      share: { data: { key: string }; reply: Record<string, never> };
      fork: { data: { key: string; into?: string; from?: string }; reply: { title: string } };
      trash: { data: {}; reply: { files: TrashedFile[] } };
      restore: { data: { key: string }; reply: { title?: string } };
      new: { data: { host: string; folder: string }; reply: Record<string, never> };
      empty: { data: { files?: { key: string; deleted: number }[] }; reply: Record<string, never> };
      home: { data: { key: string } | { host: string; folder: string }; reply: { added: boolean } };
      mkdir: { data: { host: string; name: string; parent: string; color?: string; icon?: string }; reply: { folder: IndexedFolder } };
      folder: { data: { host: string; folder: string; name?: string; parent?: string; color?: string; icon?: string }; reply: { folder: IndexedFolder } };
      rmdir: { data: { host: string; folder: string }; reply: Record<string, never> };
    };
  };
  "alto:set-title": { data: { title: string }; reply: Record<string, never> };
  "alto:keeps-unsent": { data: {}; reply: Record<string, never> };
  "alto:share-sheet": { data: { actor?: string }; reply: Record<string, never> };
  "alto:share-file": { data: {}; reply: { url: string; created: boolean } };
  "alto:sign-in": { data: {}; reply: Record<string, never> };
  "alto:check-update": { data: {}; reply: UpdateCheck };
  "alto:dbat-broker": { data: Target; reply: { dbat?: BrokerInfo; signedOut?: boolean } };
  "alto:dbat-build": { data: Target & { again?: true }; reply: { hash: string } };
  "alto:dbat-connect": { data: Target; reply: { connected: boolean; offline?: true } };
  "alto:agents-start": { data: PageFile & { name?: string; brief?: string; provider?: string; model?: string; effort?: string }; reply: { session: AgentSession | null } };
  "alto:agents-can-start": { data: PageFile; reply: { can?: boolean } };
  "alto:agents-conversation": {
    ops: {
      watch: { data: { session: string; watch: string }; reply: Record<string, never> };
      unwatch: { data: { watch: string }; reply: Record<string, never> };
      send: { data: { session: string; text: string }; reply: Record<string, never> };
      interrupt: { data: { session: string }; reply: Record<string, never> };
    };
  };
  "alto:agents-list": { data: PageFile; reply: { sessions: AgentSession[] } };
  "alto:agents-end": { data: PageFile & { session: string }; reply: Record<string, never> };
  "alto:agents-attach": { data: PageFile & { session?: string }; reply: { session: AgentSession | null } };
  "alto:agents-detach": { data: PageFile & { session: string }; reply: Record<string, never> };
  "alto:agents-watch": { data: PageFile; reply: { sessions: AgentSession[] } };
  "alto:agents-unwatch": { data: PageFile; reply: Record<string, never> };
  "alto:agents-show": { data: PageFile & { session: string }; reply: Record<string, never> };
  "alto:sign": Untyped;
  "alto:old-chats": Untyped;
  "alto:drafts-create": { data: { name: string; files: Record<string, string> }; reply: { draft: string } };
  "alto:drafts-read": { data: { draft: string }; reply: { files: Record<string, string> } };
  "alto:drafts-write": { data: { draft: string; files: Record<string, string | null> }; reply: Record<string, never> };
  "alto:drafts-open": { data: { draft: string }; reply: Record<string, never> };
  "alto:drafts-logs": { data: { draft: string; since?: number }; reply: { logs: DraftLog[] } };
  "alto:backend": { data: {}; reply: Record<string, never> };
  "alto:live-file": { data: {}; reply: { url: string } };
  "alto:restart": { data: {}; reply: never };
  "alto:permission": { data: { cap: Capability; request?: true }; reply: { state: PermissionState } };
  "alto:connections": {
    ops: {
      add: { data: { url: string; label?: string; liveWorker?: string }; reply: { connection: { id: string } } };
      list: { data: {}; reply: { connections: Connection[] } };
      remove: { data: { connection: string }; reply: { removed: boolean } };
      fetch: { data: { connection: string; request: { method: string; url: string; headers: Record<string, string>; body: string | null } }; reply: { answer: { status: number; headers: Record<string, string>; body: string } } };
    };
  };
  "alto:open-settings": { data: {}; reply: Record<string, never> };
  "alto:open-external": { data: { url: string }; reply: Record<string, never> };
  "alto:sign-in-redirect": { data: { url: string }; reply: Record<string, never> };
}>;

type Part<T, F extends string> = T extends Record<F, infer V> ? V : never;
export type ShellRequestData<K extends ShellRequestName> = ShellRequestShapes[K] extends { data: infer D extends object } ? D : never;
export type ShellRequestReply<K extends ShellRequestName> = Part<ShellRequestShapes[K], "reply">;
export type ShellRequestOp<K extends ShellRequestName> = keyof Part<ShellRequestShapes[K], "ops">;
export type ShellRequestOpData<K extends ShellRequestName, O extends ShellRequestOp<K>> = Part<Part<ShellRequestShapes[K], "ops">[O], "data">;
export type ShellRequestOpReply<K extends ShellRequestName, O extends ShellRequestOp<K>> = Part<Part<ShellRequestShapes[K], "ops">[O], "reply">;
