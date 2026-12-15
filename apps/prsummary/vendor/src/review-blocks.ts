/**
 * Review blocks: an API-signature diff that nom writes as data in a message, and nomOS draws natively. Authored as a
 * fenced code block whose language says which, with JSON inside:
 *
 *   ```nomos-api-diff
 *   { "title": …, "packages": … }
 *   ```
 *
 * Pure and relative-import only.
 */

export const API_DIFF_LANG = "nomos-api-diff";
export const REVIEW_BLOCK_LANGS = [API_DIFF_LANG] as const;
export type ReviewBlockLang = (typeof REVIEW_BLOCK_LANGS)[number];
export const isReviewBlockLang = (lang: string): lang is ReviewBlockLang => (REVIEW_BLOCK_LANGS as readonly string[]).includes(lang);

// ── API diff ──────────────────────────────────────────────────────────────────────────────

export const API_CHANGE_STATUSES = ["added", "removed", "changed"] as const;
export type ApiChangeStatus = (typeof API_CHANGE_STATUSES)[number];
export const API_LANGUAGES = ["ts", "py"] as const;
export type ApiLanguage = (typeof API_LANGUAGES)[number];

export type ApiChange = {
  status: ApiChangeStatus;
  /** What changed: `DurableAGUI`, `DurableAGUI.routes`, `POST /agent`, `[postgres]`. */
  symbol: string;
  /** function, class, method, type, interface, const, route, extra, module, … (free text, short). */
  kind?: string;
  /** The signature before (removed, changed). */
  before?: string;
  /** The signature after (added, changed). */
  after?: string;
  /** A sub-heading inside its package ("Routes", "Thread stores"); changes with the same group sit together. */
  group?: string;
  note?: string;
};

export type ApiPackage = {
  /** `@assistant-ui/react-ag-ui`, `assistant-stream`. */
  name: string;
  language?: ApiLanguage;
  /** Where it's published; defaults from the language (npm, PyPI). */
  registry?: string;
  visibility?: "public" | "internal";
  /** A line about the package as a whole ("No export changes; behavior only: …"). */
  note?: string;
  changes: ApiChange[];
};

export type ApiDiff = {
  kind?: "api-diff";
  title?: string;
  /** What it compares: `assistant-ui/assistant-ui#10422`, `v0.11..v0.12`. */
  source?: string;
  note?: string;
  packages: ApiPackage[];
};

// ── Checking ──────────────────────────────────────────────────────────────────────────────

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** JSON text (or a value) as an API diff, checked; the error says what's wrong and where. */
export function checkApiDiff(input: unknown): Checked<ApiDiff> {
  let raw = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      return fail(`Not JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!isObj(raw)) return fail("An API diff is a JSON object with packages.");
  if (raw.kind !== undefined && raw.kind !== "api-diff") return fail(`kind is "api-diff", not ${JSON.stringify(raw.kind)}.`);
  if (!Array.isArray(raw.packages) || !raw.packages.length) return fail("packages: a list of packages, at least one.");
  const packages: ApiPackage[] = [];
  for (const [i, p] of raw.packages.entries()) {
    const at = `packages[${i}]`;
    if (!isObj(p)) return fail(`${at} is an object.`);
    const name = str(p.name);
    if (!name) return fail(`${at}.name is required.`);
    if (p.language !== undefined && !API_LANGUAGES.includes(p.language as ApiLanguage)) return fail(`${at}.language is ${API_LANGUAGES.join(" or ")}.`);
    if (p.visibility !== undefined && p.visibility !== "public" && p.visibility !== "internal") return fail(`${at}.visibility is public or internal.`);
    const changesIn = p.changes ?? [];
    if (!Array.isArray(changesIn)) return fail(`${at}.changes is a list.`);
    const changes: ApiChange[] = [];
    for (const [j, c] of changesIn.entries()) {
      const cat = `${at}.changes[${j}]`;
      if (!isObj(c)) return fail(`${cat} is an object.`);
      if (!API_CHANGE_STATUSES.includes(c.status as ApiChangeStatus)) return fail(`${cat}.status is ${API_CHANGE_STATUSES.join(", ")}.`);
      const symbol = str(c.symbol);
      if (!symbol) return fail(`${cat}.symbol is required.`);
      for (const k of ["kind", "before", "after", "group", "note"] as const) if (c[k] !== undefined && typeof c[k] !== "string") return fail(`${cat}.${k} is text.`);
      const status = c.status as ApiChangeStatus;
      if (status === "changed" && (!str(c.before) || !str(c.after))) return fail(`${cat}: a changed symbol has both before and after.`);
      changes.push({
        status,
        symbol,
        ...(str(c.kind) && { kind: str(c.kind) }),
        ...(str(c.before) && status !== "added" && { before: c.before as string }),
        ...(str(c.after) && status !== "removed" && { after: c.after as string }),
        ...(str(c.group) && { group: str(c.group) }),
        ...(str(c.note) && { note: str(c.note) }),
      });
    }
    if (!changes.length && !str(p.note)) return fail(`${at} has no changes: give a note saying so ("No export changes").`);
    packages.push({
      name,
      ...(p.language !== undefined && { language: p.language as ApiLanguage }),
      ...(str(p.registry) && { registry: str(p.registry) }),
      ...(p.visibility !== undefined && { visibility: p.visibility as "public" | "internal" }),
      ...(str(p.note) && { note: str(p.note) }),
      changes,
    });
  }
  return {
    ok: true,
    value: {
      kind: "api-diff",
      ...(str(raw.title) && { title: str(raw.title) }),
      ...(str(raw.source) && { source: str(raw.source) }),
      ...(str(raw.note) && { note: str(raw.note) }),
      packages,
    },
  };
}

export type ReviewBlock = { lang: typeof API_DIFF_LANG; value: ApiDiff };

/** A fenced block's language and body as a review block; an error when it's one but doesn't check out. */
export function checkReviewBlock(lang: ReviewBlockLang, body: string): Checked<ReviewBlock> {
  const r = checkApiDiff(body);
  return r.ok ? { ok: true, value: { lang, value: r.value } } : r;
}

// ── For the views ─────────────────────────────────────────────────────────────────────

export const registryOf = (p: Pick<ApiPackage, "registry" | "language">) => p.registry ?? (p.language === "py" ? "PyPI" : p.language === "ts" ? "npm" : undefined);

/** Counts of a diff's changes by status. */
export function apiDiffCounts(d: ApiDiff | ApiPackage[]): Record<ApiChangeStatus, number> {
  const out = { added: 0, removed: 0, changed: 0 };
  for (const p of Array.isArray(d) ? d : d.packages) for (const c of p.changes) out[c.status]++;
  return out;
}
