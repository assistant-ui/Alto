// A copy of assistant-ui/tracehub src/redact/redact.ts at 7847917cb763821e5adc1e8e2c760ea8d21a64d6: change it there, then pnpm tracehub:sync.
// A redacted span becomes a placeholder that says what it was, never its
// value: `[secret:github-token]`, `[email:@example.com]`, `[phone]`.
export function placeholder(type: string): string {
  return `[secret:${type.replaceAll("_", "-")}]`;
}

// A placeholder of any kind, including the plain `[redacted]` of traces
// stored before placeholders had types: a detector run again over redacted
// text leaves them alone.
const PLACEHOLDER =
  /^\[(?:redacted|secret:[a-z0-9-]+|email:@[A-Za-z0-9.-]+|phone|card|address)\]$/;

export function isPlaceholder(text: string): boolean {
  return PLACEHOLDER.test(text);
}

export interface RedactOptions {
  roots?: string[] | undefined;
  // Rewritten to "~" wherever it appears.
  homeDir?: string | undefined;
  // Anonymize common absolute home prefixes, preserving the useful path suffix.
  homePaths?: boolean | undefined;
  // Literals that are always redacted.
  deny?: string[] | undefined;
}

export interface Finding {
  type: string;
  count: number;
}

interface Detector {
  type: string;
  run(text: Text, opts: RedactOptions, hit: () => void): Text;
}

// An escape written out in a text: of a URL (`%3D`), of a string or of JSON
// (`\\n`, `\\"`, `\\x3d`, `\\u003d`), once or several times over (`%253D`,
// `\\\\n`), and a terminal's colour code.
const ESCAPE =
  // eslint-disable-next-line no-control-regex
  /(?:\u001b|(?<!\\)\\+(?:u001b|x1b|033|e))\[[0-9;]*m|%(?:25)*([0-9a-f]{2})|(?<!\\)\\+(?:x([0-9a-f]{2})|u([0-9a-f]{4})|([nrt"'/]))/gi;
const ESCAPED: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

// A text as the detectors see it: as it is written or, `unescaped`, with each
// written-out escape as the one character it stands for. What they replace is
// cut out of the text as it is written, by position, and the escapes around it
// stay: so no detector has to know about escapes.
class Text {
  readonly written: string;
  private readonly seen: string;
  // Where each character of `seen`, and its end, is in `written`; none when
  // they are the same.
  private readonly at: Int32Array | undefined;

  private constructor(written: string, seen = written, at?: Int32Array) {
    this.written = written;
    this.seen = seen;
    this.at = at;
  }

  static of(written: string): Text {
    return new Text(written);
  }

  // Undefined for a text without escapes.
  static unescaped(written: string): Text | undefined {
    const at = new Int32Array(written.length + 1);
    let seen = "";
    let from = 0;
    const copy = (to: number) => {
      for (let k = from; k < to; k++) at[seen.length + k - from] = k;
      seen += written.slice(from, to);
    };
    for (const m of written.matchAll(ESCAPE)) {
      copy(m.index);
      at[seen.length] = m.index;
      const code = m[1] ?? m[2] ?? m[3];
      seen += code
        ? String.fromCharCode(parseInt(code, 16))
        : m[4]
          ? (ESCAPED[m[4].toLowerCase()] ?? m[4])
          : " ";
      from = m.index + m[0].length;
    }
    if (!from) return undefined;
    copy(written.length);
    at[seen.length] = written.length;
    return new Text(written, seen, at.subarray(0, seen.length + 1));
  }

  slice(from: number, to: number): string {
    return this.seen.slice(from, to);
  }

  // As String.replace with a global pattern and a function.
  replace(
    re: RegExp,
    by: (match: string, ...args: any[]) => string, // eslint-disable-line @typescript-eslint/no-explicit-any
  ): Text {
    const at = this.at;
    if (!at) {
      const written = this.written.replace(re, by);
      return written === this.written ? this : Text.of(written);
    }
    let written = "";
    let seen = "";
    const places: Int32Array[] = [];
    let from = 0;
    const copy = (to: number) => {
      const shift = written.length - at[from]!;
      places.push(at.subarray(from, to).map((p) => p + shift));
      seen += this.seen.slice(from, to);
      written += this.written.slice(at[from], at[to]);
    };
    for (const m of this.seen.matchAll(re)) {
      const out = by(...(m as unknown as [string]), m.index, this.seen);
      if (out === m[0]) continue;
      // What a detector keeps of its match (a name, a domain) stays as it
      // is written.
      let kept = 0;
      const end = Math.min(m[0].length, out.length);
      while (kept < end && m[0][kept] === out[kept]) kept++;
      let tail = 0;
      while (kept + tail < end && m[0].at(-1 - tail) === out.at(-1 - tail))
        tail++;
      copy(m.index + kept);
      const put = out.slice(kept, out.length - tail);
      places.push(Int32Array.from(put, (_, k) => written.length + k));
      seen += put;
      written += put;
      from = m.index + m[0].length - tail;
    }
    if (!places.length) return this;
    copy(this.seen.length);
    places.push(Int32Array.of(written.length));
    const all = new Int32Array(seen.length + 1);
    let k = 0;
    for (const p of places) {
      all.set(p, k);
      k += p.length;
    }
    return new Text(written, seen, all);
  }
}

const ENTROPY_THRESHOLD = 3.8;
const ENTROPY_MIN_LENGTH = 32;
const HEX_KEYWORD_WINDOW = 40;
const HEX_KEYWORD = /(token|secret|key|password|bearer|auth|api)/i;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function whole(type: string, re: RegExp, as = placeholder(type)): Detector {
  return {
    type,
    run: (text, _opts, hit) =>
      text.replace(re, () => {
        hit();
        return as;
      }),
  };
}

function keepPrefix(
  type: string,
  re: RegExp,
  as = placeholder(type),
): Detector {
  return {
    type,
    run: (text, _opts, hit) =>
      text.replace(re, (m: string, prefix: string) => {
        if (isPlaceholder(m.slice(prefix.length))) return m;
        hit();
        return `${prefix}${as}`;
      }),
  };
}

export function shannonEntropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const HEX = /^[0-9a-f]+$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOSTNAME = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

// A random secret almost always carries several digits and mixes character
// classes; long identifiers, paths and hostnames do not, so they never reach
// the entropy measurement. Neither does hex, which has detectors of its own
// that leave a commit sha alone.
export function looksLikeSecretToken(token: string): boolean {
  if (token.length < ENTROPY_MIN_LENGTH) return false;

  const digits = (token.match(/\d/g) ?? []).length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(token));
  if (digits < 2 || classes.length < 2) return false;

  if (HEX.test(token) || UUID.test(token) || HOSTNAME.test(token)) return false;
  const isPath = /^[~.]?\//.test(token);
  const isPathLike = token.includes("/") && !/[+=]/.test(token);
  if (isPath || isPathLike) return false;

  return shannonEntropy(token) > ENTROPY_THRESHOLD;
}

// A `.env` name that says its value is secret.
const ENV_SECRET_NAME =
  /(?:SECRET|PASS(?:WORD|WD)?|PWD|PRIVATE|CREDENTIALS?|SALT|SIGNING|DSN|COOKIE|API_?KEY|ACCESS_?KEY|AUTH_?TOKEN)/;

// A value that reads like a generated secret rather than a word, a number,
// a path or a URL: shorter than looksLikeSecretToken asks, as a `.env` value
// sits next to a name that says what it is.
function looksRandom(value: string): boolean {
  if (value.length < 16 || /^(?:https?:)?\/\/|^[~.]?\//.test(value))
    return false;
  const digits = (value.match(/\d/g) ?? []).length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(value));
  if (digits < 2 || classes.length < 2) return false;
  if (HEX.test(value) || UUID.test(value) || HOSTNAME.test(value)) return false;
  return shannonEntropy(value) > 3.5;
}

// 13 to 19 digits, grouped by one kind of separator or none, of a card
// brand's numbers, with a valid Luhn check digit. Timestamps and ids that
// start with 1 are not card numbers.
function isCardNumber(text: string): boolean {
  const separators = new Set(text.replace(/\d/g, ""));
  if (separators.size > 1) return false;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  if (
    !/^(?:4|5[1-5]|2[2-7]|3[47]|3[0689]|6(?:011|5|4[4-9]|22)|35)/.test(digits)
  )
    return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

// A phone number written as one: +<country> with grouped digits, E.164, or
// a North American number with its separators. Dates, versions, ports and
// bare digit runs (ids) are not.
const PHONE =
  /(?<![\w+./-])(?:\+\d{1,3}(?:[ .-]?\(\d{1,4}\))?(?:[ .-]\d{1,5}){2,5}|\+\d{10,15}|\([2-9]\d{2}\) ?\d{3}[-.]\d{4}|[2-9]\d{2}-\d{3}-\d{4}|[2-9]\d{2}\.\d{3}\.\d{4})(?![\w./-]*\d)(?![\w-])/g;

const EMAIL =
  /(?<![\w.%+-])([A-Za-z0-9][A-Za-z0-9._%+-]*)@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})(?![\w-])/g;
const NO_PERSON = /^(?:git|no-?reply|donotreply|do-not-reply)$/i;

// A street line: a number, up to four capitalized words and a street type,
// with an apartment or suite when one follows.
const STREET_ADDRESS =
  /\b\d{1,6}[A-Za-z]?(?:-\d{1,4})?\s+(?:[NSEW]\.?\s+)?(?:[A-Z][A-Za-z'-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Place|Pl|Terrace|Way|Parkway|Pkwy|Highway|Hwy|Square|Sq|Circle|Cir|Crescent|Close|Mews|Strasse|Straße)\b\.?(?:,?\s+(?:Apt|Apartment|Suite|Ste|Unit|Floor|Fl|#)\.?\s*[A-Za-z0-9-]+)?/g;

// `scheme://user:` with a password after it.
const URL_USER = /[a-z0-9+.-]:\/\/[^/:@]*:(?!\d{1,5}[/?#])(?=.)/i;

const DETECTORS: Detector[] = [
  {
    type: "deny_list",
    run: (text, opts, hit) => {
      let out = text;
      for (const literal of opts.deny ?? []) {
        if (!literal) continue;
        out = out.replace(new RegExp(escapeRegExp(literal), "g"), () => {
          hit();
          return placeholder("deny_list");
        });
      }
      return out;
    },
  },
  // The password runs to the last `@` of its word (it may hold `/` and `@`),
  // unless it is a port and path (`host:3000/@user`). Each word is read once,
  // however long: a cloud database's token runs to thousands of characters.
  {
    type: "url_credentials",
    run: (text, _opts, hit) =>
      text.replace(/[^\s"'`]+/g, (word) => {
        const at = word.lastIndexOf("@");
        const start = URL_USER.exec(word.slice(0, Math.max(0, at)));
        if (!start) return word;
        const from = start.index + start[0].length;
        if (isPlaceholder(word.slice(from, at))) return word;
        hit();
        return `${word.slice(0, from)}${placeholder("url_credentials")}${word.slice(at)}`;
      }),
  },
  // A cookie's name and a key's name are bounded, and a PEM block with no end
  // runs to the end in the same match: each start then reads a bounded
  // stretch, so a long run that almost matches costs its length, not its
  // square.
  whole(
    "pem_block",
    /-----BEGIN [A-Z ]+-----(?:[\s\S]*?-----END [A-Z ]+-----|[\s\S]*$)/g,
  ),
  whole("anthropic_key", /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g),
  whole("openai_key", /\bsk-[A-Za-z0-9_-]{8,}\b/g),
  whole("stripe_key", /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}\b/g),
  whole("webhook_secret", /\bwhsec_[A-Za-z0-9]{8,}\b/g),
  whole("github_token", /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g),
  whole("github_token", /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g),
  whole("gitlab_token", /\bglpat-[A-Za-z0-9_-]{16,}\b/g),
  whole("aws_key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g),
  whole("slack_token", /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g),
  whole("google_api_key", /\bAIza[0-9A-Za-z_-]{30,}\b/g),
  // What Google AI Studio makes since May 2026: about 50 characters after the
  // dot, a length Google doesn't document.
  whole("google_api_key", /\bAQ\.[A-Za-z0-9_-]{30,}/g),
  // A user's or, with one more letter (`ya29.c.`), a service account's.
  whole("google_oauth_token", /\bya29\.(?:[a-z]\.)?[A-Za-z0-9_-]{20,}/g),
  whole("neon_key", /\bnpg_[A-Za-z0-9]{8,}\b/g),
  whole("pat_token", /\bpat_[A-Za-z0-9_-]{16,}\b/g),
  whole("square_token", /\bsq0[a-z]{3}-[A-Za-z0-9_-]{16,}\b/g),
  whole("dotted_token", /\btoken\.[A-Za-z0-9_-]{20,}\b/g),
  whole("npm_token", /\bnpm_[A-Za-z0-9]{36}\b/g),
  whole("huggingface_token", /\bhf_[A-Za-z0-9]{30,}\b/g),
  whole("pypi_token", /\bpypi-[A-Za-z0-9_-]{50,}/g),
  whole("sendgrid_key", /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g),
  whole("linear_key", /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}\b/g),
  whole("shopify_token", /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g),
  whole(
    "doppler_token",
    /\bdp\.(?:st|ct|sa|scim|audit|pt)\.[A-Za-z0-9_-]{20,}/g,
  ),
  whole("sentry_token", /\bsntr[ysu]_[A-Za-z0-9_=+/.-]{20,}/g),
  whole("age_secret_key", /\bAGE-SECRET-KEY-1[0-9A-Z]{58}\b/g),
  whole("telegram_bot_token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g),
  whole(
    "slack_webhook",
    /\bhttps:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+/g,
  ),
  whole(
    "discord_webhook",
    /\bhttps:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g,
  ),
  // From the `eyJ` in its first part. That part is read once, from its start,
  // however often it says `eyJ`.
  {
    type: "jwt",
    run: (text, _opts, hit) =>
      text.replace(
        /(?<![\w-])(?=[\w-]*?\beyJ[\w-]{10})[\w-]+\.[\w-]{10,}(?:\.[\w-]*)?/g,
        (m) => {
          hit();
          return m.slice(0, m.search(/\beyJ[\w-]{10}/)) + placeholder("jwt");
        },
      ),
  },
  keepPrefix(
    "authorization_header",
    /(\bauthorization\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?\S+/gi,
  ),
  keepPrefix("bearer_token", /(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/g),
  keepPrefix("basic_auth", /(\bBasic\s+)[A-Za-z0-9+/]{8,}={0,2}/g),
  // A request's or response's cookies, as a header, a header in JSON, or
  // curl's --cookie: everything after the name, to the end of the line.
  keepPrefix(
    "cookie",
    /(\b(?:set-)?cookie["']?\s*:\s*["']?)(?=[^\s=;"'`]{1,256}=)[^\r\n"'`]+/gi,
  ),
  keepPrefix("cookie", /(--cookie[\s=]+["']?)[^\s"'`]+=[^\r\n"'`]*/g),
  // A quoted value runs to its closing quote, spaces, commas and all.
  keepPrefix(
    "keyed_assignment",
    /((?<!\[)\b(?:(?:[A-Za-z0-9]+[_-]){1,24}(?:key|token|secret|password|passwd|pwd)|password|passwd|pwd|secret|token|credentials?)\s*[=:]\s*["']?)(?:(?<=")(?:\\.|[^"\\\r\n])+|(?<=')(?:\\.|[^'\\\r\n])+|[^\s"'&,;]+)/gi,
  ),
  keepPrefix(
    "keyed_assignment",
    /((?<!\[)\b(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)\s*[=:]\s*["']?)(?:(?<=")(?:\\.|[^"\\\r\n])+|(?<=')(?:\\.|[^'\\\r\n])+|[^\s"'&,;]+)/g,
  ),
  keepPrefix(
    "json_secret_assignment",
    /((?<![a-z0-9_-])(?:[a-z0-9_-]*(?:password|passwd|secret|token|api_key|apikey|private_key|credentials?))["']\s*:\s*["'])(?:(?<=")(?:\\.|[^"\\\r\n])+|(?<=')(?:\\.|[^'\\\r\n])+)/gi,
  ),
  // `.env` lines: NAME=value, where the name says secret or the value looks
  // random. Names ending in KEY, TOKEN, SECRET or PASSWORD were caught above.
  {
    type: "env_assignment",
    run: (text, _opts, hit) =>
      text.replace(
        /^([^\S\r\n\u2028\u2029]*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*["']?)([^\s"'`#]+)/gm,
        (m, prefix: string, name: string, value: string) => {
          if (isPlaceholder(value)) return m;
          if (!ENV_SECRET_NAME.test(name) && !looksRandom(value)) return m;
          hit();
          return `${prefix}${placeholder("env_assignment")}`;
        },
      ),
  },
  whole("long_hex", /\b[0-9a-fA-F]{64,}\b/g),
  {
    type: "keyed_hex",
    run: (text, _opts, hit) =>
      text.replace(/\b[0-9a-fA-F]{32,63}\b/g, (m, offset: number) => {
        const start = Math.max(0, offset - HEX_KEYWORD_WINDOW);
        if (!HEX_KEYWORD.test(text.slice(start, offset))) return m;
        hit();
        return placeholder("keyed_hex");
      }),
  },
  {
    type: "card_number",
    run: (text, _opts, hit) =>
      text.replace(/(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-])/g, (m) => {
        if (!isCardNumber(m)) return m;
        hit();
        return "[card]";
      }),
  },
  {
    type: "phone_number",
    run: (text, _opts, hit) =>
      text.replace(PHONE, (m) => {
        const digits = m.replace(/\D/g, "").length;
        if (digits < 10 || digits > 15) return m;
        hit();
        return "[phone]";
      }),
  },
  // The local part goes, the domain stays: which organization wrote is
  // useful, who is not. Addresses that name no person stay: `git@` of an SSH
  // remote, `noreply@` and GitHub's no-reply addresses.
  {
    type: "email",
    run: (text, _opts, hit) =>
      text.replace(EMAIL, (m, local: string, domain: string, at: number) => {
        if (
          NO_PERSON.test(local) ||
          /users\.noreply\.github\.com$/i.test(domain) ||
          // `pkg@1.2.3-rc.beta` is a version, not a domain.
          domain.split(".").some((label) => !/[A-Za-z]/.test(label))
        )
          return m;
        if (text.slice(Math.max(0, at - 3), at) === "://") return m;
        hit();
        return `[email:@${domain}]`;
      }),
  },
  whole("street_address", STREET_ADDRESS, "[address]"),
  {
    type: "local_path",
    run: (text, opts, hit) => {
      let out = text;
      const roots = (opts.roots ?? [])
        .map((root) => root.replace(/\/+$/, ""))
        .filter(Boolean)
        .flatMap((root) => [root, `/private${root}`])
        .sort((a, b) => b.length - a.length);
      if (roots.length) {
        out = out.replace(
          new RegExp(
            `(?<![\\w./~-])(?:${roots.map(escapeRegExp).join("|")})(?=/|[\\s"'\x60<>]|$)`,
            "g",
          ),
          () => {
            hit();
            return ".";
          },
        );
      }
      if (opts.homePaths) {
        out = out.replace(
          /(?:\/private)?\/(?:tmp\/claude-\d+\/[A-Za-z0-9-]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|var\/folders\/[^/\s"'`<>]+\/[^/\s"'`<>]+\/T)(?=\/|[\s"'`<>]|$)/gi,
          () => {
            hit();
            return "<tmp>";
          },
        );
      }
      const encodedHome = opts.homeDir
        ?.replace(/\/+$/, "")
        .replace(/[^A-Za-z0-9-]/g, "-");
      if (encodedHome) {
        out = out.replace(
          new RegExp(
            `(?<=^|[\\s"'\x60/=(:])${escapeRegExp(encodedHome)}(?![A-Za-z0-9])`,
            "g",
          ),
          () => {
            hit();
            return "~";
          },
        );
      }
      if (opts.homePaths) {
        out = out.replace(
          /(?<=^|[\s"'`/=(:])-(?:Users|home)-[A-Za-z0-9]+(?=-)/g,
          () => {
            hit();
            return "-~";
          },
        );
      }
      return out;
    },
  },
  {
    type: "home_path",
    run: (text, opts, hit) =>
      opts.homePaths
        ? text.replace(
            /(?:\/private)?\/(?:Users|home)\/[^/\s"'`<>]+(?=\/|[\s"'`<>]|$)|[A-Za-z]:\\Users\\[^\\\s"'`<>]+(?=\\|[\s"'`<>]|$)/g,
            () => {
              hit();
              return "~";
            },
          )
        : text,
  },
  {
    type: "high_entropy",
    run: (text, _opts, hit) =>
      text.replace(/[A-Za-z0-9_\-+/=.]{32,}/g, (m) => {
        if (!looksLikeSecretToken(m)) return m;
        hit();
        return placeholder("high_entropy");
      }),
  },
];

// Counts of findings by detector, merged across the strings of a value or
// the lines of a session.
export type FindingCounts = Map<string, number>;

function addFinding(counts: FindingCounts, type: string, count = 1): void {
  counts.set(type, (counts.get(type) ?? 0) + count);
}

export function addFindings(counts: FindingCounts, findings: Finding[]): void {
  for (const f of findings) addFinding(counts, f.type, f.count);
}

export function findingsOf(counts: FindingCounts): Finding[] {
  return [...counts].map(([type, count]) => ({ type, count }));
}

// "2 findings (github_token ×1, aws_key ×1)": types and counts, never values.
export function formatFindings(findings: Finding[]): string {
  const total = findings.reduce((n, f) => n + f.count, 0);
  const byType = findings.map((f) => `${f.type} ×${f.count}`).join(", ");
  return `${total} finding${total === 1 ? "" : "s"} (${byType})`;
}

export function redactText(
  text: string,
  opts: RedactOptions = {},
): { text: string; findings: Finding[] } {
  const counts: FindingCounts = new Map();
  // Once over the text as it is written, then over what its escapes say: the
  // second pass can only add to what the first one hides.
  let out = text;
  for (const view of [Text.of, Text.unescaped]) {
    let seen = view(out);
    if (!seen) continue;
    for (const detector of DETECTORS)
      seen = detector.run(seen, opts, () => addFinding(counts, detector.type));
    out = seen.written;
  }
  if (opts.homeDir) out = rewriteHome(out, opts.homeDir);
  return { text: out, findings: findingsOf(counts) };
}

function redactDeep(
  value: unknown,
  opts: RedactOptions,
  counts: FindingCounts,
): unknown {
  if (typeof value === "string") {
    const redacted = redactText(value, opts);
    addFindings(counts, redacted.findings);
    return redacted.text;
  }
  if (Array.isArray(value)) {
    return value.map((v) => redactDeep(v, opts, counts));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([k, v]) => [
      k,
      /^(?:(?:.*[_-])?(?:password|passwd|secret|token|api_key|private_key|credentials?)|accessToken|refreshToken)$/i.test(
        k,
      ) &&
      typeof v === "string" &&
      !isPlaceholder(v)
        ? placeholder("secret_property")
        : redactDeep(v, opts, counts),
    ]);
    return Object.fromEntries(entries);
  }
  return value;
}

// Every string in a JSON value, redacted.
export function redactValue<T>(
  value: T,
  opts: RedactOptions = {},
): { value: T; findings: Finding[] } {
  const counts: FindingCounts = new Map();
  const out = redactDeep(value, opts, counts) as T;
  return { value: out, findings: findingsOf(counts) };
}

export function rewriteHome(text: string, homeDir: string): string {
  const trimmed = homeDir.replace(/\/+$/, "");
  if (!trimmed) return text;
  const home = new RegExp(
    `(?:/private)?${escapeRegExp(trimmed)}(?=/|\\b)`,
    "g",
  );
  return text.replace(home, "~");
}
