import type { DurableObjectState } from "cloudflare:workers";
import type { Meta } from "./app-runner";
import { NO_STORE, fail } from "../../answers";
import type { Deployed } from "../../apps/deployment/deploy";
import { randomId } from "../../b64";
import type { BlobInfo, Blobs } from "../../files/storage/blobs";
import { EXPORTER, EXPORT_LIMITS, STORED, exportRefusal, readme, type ReaderStub, type SpoolStub, type Stored } from "../../identity/accounts/export";
import type { Env } from "../../platform/config";
import { log } from "../../platform/log";
import { streamOf, zip, type ZipEntry } from "../../platform/zip";
import { COMPATIBILITY_DATE, configVersion } from "../../runtime";

interface ExportFile {
  facets(): Pick<DurableObjectState["facets"], "get" | "delete">;
  loader(): Pick<Env["LOADER"], "get">;
  kv(): Pick<DurableObjectState["storage"]["kv"], "get" | "put" | "delete">;
  running(): Deployed | undefined;
  meta(): Meta | undefined;
  blobs(): Promise<Blobs>;
  named(meta: Meta): Promise<{ name: string } | null>;
  asCopier(read: (reader: ReaderStub) => Promise<void>, open: () => unknown): Promise<void>;
  id(meta: Meta): string;
  publicDid(app: string): Promise<string>;
  idsOf(users: string[]): Promise<Record<string, string>>;
}

export class RunnerExport {
  readonly #file: ExportFile;

  constructor(file: ExportFile) {
    this.#file = file;
  }

  /** One of the exporter's classes over the facet `name`: the platform's own code, with no network. */
  #exporter(name: string, cls: "Reader" | "Spool"): unknown {
    return this.#file.facets().get(name, async () => {
      const worker = this.#file.loader().get(`alto-exporter:${configVersion({ EXPORTER })}`, async () => ({
        compatibilityDate: COMPATIBILITY_DATE,
        mainModule: "exporter.js",
        modules: { "exporter.js": { js: EXPORTER } },
        globalOutbound: null,
      }));
      return { class: worker.getDurableObjectClass(cls) };
    });
  }

  /** Deletes what the download `id` kept of the file until it was sent: what it hasn't sent yet, it can't. */
  dropSpool(id: string | undefined) {
    if (!id) return;
    try {
      this.#file.facets().delete(`export:${id}`);
    } catch {
      // There is none.
    }
    if (this.#file.kv().get("exporting") === id) this.#file.kv().delete("exporting");
  }

  /** GET _export: this file is only read. A new download ends the one before, whose reader may be gone without a word. */
  async download(request: Request, meta: Meta, isOwner: boolean): Promise<Response> {
    const running = this.#file.running();
    const refused = exportRefusal(request.method, isOwner, running);
    if (refused) return fail(refused.code, refused.message, refused.status);
    this.dropSpool(this.#file.kv().get<string>("exporting"));
    const id = randomId(12);
    this.#file.kv().put("exporting", id);
    try {
      const blobs = await this.#file.blobs();
      const held: BlobInfo[] = [];
      for (let page = blobs.list(); page.length; page = blobs.list({ after: page.at(-1) })) held.push(...page);
      if (held.reduce((n, b) => n + b.size, 0) > EXPORT_LIMITS.blobBytes || held.reduce((n, b) => n + b.parts, 0) > EXPORT_LIMITS.blobParts) {
        this.dropSpool(id);
        return fail("too-big", "This file has more than 1 GB of attachments, or too many of them, to export in one piece yet.", 413);
      }
      const title = (await this.#file.named(meta))?.name ?? meta.className;
      const spool = this.#exporter(`export:${id}`, "Spool") as SpoolStub;
      await this.#file.asCopier(
        async (reader) => {
          for (const part of STORED) for (let bytes = await reader.read(part); bytes; bytes = await reader.read(part)) await spool.put(part, bytes);
        },
        () => this.#exporter("app", "Reader"),
      );
      const made = new Date();
      const file = {
        format: "alto-file-copy",
        formatVersion: 1,
        made: made.toISOString(),
        file: { title, id: this.#file.id(meta), class: meta.className },
        app: { did: await this.#file.publicDid(meta.app), version: running!.version, ...(running!.build !== undefined ? { build: running!.build } : {}), bundleHash: running!.bundleHash },
        // The owner's id in this app, as its data names them.
        you: (await this.#file.idsOf([meta.owner]))[meta.owner],
      };
      const body = streamOf(this.#sent(id, zip(this.#exported(file, readme(title, file.app.did, file.made), blobs, held, spool), made)));
      log("file-exported", { app: meta.app, class: meta.className, blobs: held.length });
      return new Response(body, { headers: { "content-type": "application/zip", ...NO_STORE } });
    } catch (e) {
      this.dropSpool(id);
      throw e;
    }
  }

  /** `bytes` as they are sent; however that ends, the spool goes with it. */
  async *#sent(id: string, bytes: AsyncGenerator<Uint8Array>): AsyncGenerator<Uint8Array> {
    try {
      yield* bytes;
    } catch (e) {
      log("export-failed", { app: this.#file.meta()?.app, error: e instanceof Error ? e.name : "unknown" });
      throw e;
    } finally {
      this.dropSpool(id);
    }
  }

  /** What is in a download, in order. */
  async *#exported(file: object, words: string, blobs: Blobs, held: BlobInfo[], spool: SpoolStub): AsyncGenerator<ZipEntry> {
    const text = (name: string, s: string): ZipEntry => ({ name, bytes: (async function* () { yield new TextEncoder().encode(s); })() });
    const stored = async function* (part: Stored) {
      for (let n = 0, bytes = await spool.get(part, 0); bytes; bytes = await spool.get(part, ++n)) yield bytes;
    };
    yield text("README.txt", words);
    yield text("file.json", `${JSON.stringify(file, null, 2)}\n`);
    for (const part of STORED) yield { name: part, bytes: stored(part) };
    const kept: object[] = [];
    for (const { key } of held) {
      // As it is now, and at that version to its end (Blobs.part throws once it is replaced).
      const info = blobs.head({ read: key });
      const at = { read: key, version: info?.version };
      const first = info && (await blobs.part(at, 0));
      if (!first) continue;
      yield {
        name: `blobs/${key}`,
        stored: true,
        bytes: (async function* () {
          yield first;
          for (let n = 1; n < info.parts; n++) {
            const part = await blobs.part(at, n);
            if (!part) throw new Error("An attachment is missing a part.");
            yield part;
          }
        })(),
      };
      kept.push({ key, type: info.type, size: info.size, added: new Date(info.at).toISOString() });
    }
    yield text("blobs.json", `${JSON.stringify(kept, null, 2)}\n`);
  }
}
