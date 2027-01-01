// A copy of assistant-ui/tracehub src/redact/redact.ts at c03cbf7318ce9a5c0817aaa8ff2ef10cb4f3df5c: change it there, then pnpm tracehub:sync.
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
  run(text: string, opts: RedactOptions, hit: () => void): string;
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

// A key known by its start. It may begin where a word does, and right after an
// escape whose last letter would hide that: a URL's (`%3DAKIA…`), or a line
// break or character in JSON within JSON (`\\nAKIA…`).
function key(type: string, re: RegExp): Detector {
  return whole(
    type,
    new RegExp(
      `(?:\\b|(?<=%[0-9A-Fa-f]{2}|\\\\[nrt]|\\\\u[0-9A-Fa-f]{4}))(?:${re.source})`,
      re.flags,
    ),
  );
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
  // The password runs to the last `@` (it may hold `/` and `@`), unless it
  // is a port and path (`host:3000/@user`). The scheme, a cookie's name and
  // a key's name are bounded, and a PEM block with no end runs to the end in
  // the same match: each start then reads a bounded stretch, so a long run
  // that almost matches costs its length, not its square.
  keepPrefix(
    "url_credentials",
    /(\b[a-z][a-z0-9+.-]{0,63}:\/\/[^\s/:@"'`]{0,256}:)(?!\d{1,5}[/?#])[^\s"'`]{1,8192}(?=@)/gi,
  ),
  whole(
    "pem_block",
    /-----BEGIN [A-Z ]+-----(?:[\s\S]*?-----END [A-Z ]+-----|[\s\S]*$)/g,
  ),
  key("anthropic_key", /sk-ant-[A-Za-z0-9_-]{8,}\b/g),
  key("openai_key", /sk-[A-Za-z0-9_-]{8,}\b/g),
  key("stripe_key", /[sr]k_(?:live|test)_[A-Za-z0-9]{8,}\b/g),
  key("webhook_secret", /whsec_[A-Za-z0-9]{8,}\b/g),
  key("github_token", /gh[pousr]_[A-Za-z0-9]{20,}\b/g),
  key("github_token", /github_pat_[A-Za-z0-9_]{20,}\b/g),
  key("gitlab_token", /glpat-[A-Za-z0-9_-]{16,}\b/g),
  key("aws_key", /(?:AKIA|ASIA)[0-9A-Z]{16}\b/g),
  key("slack_token", /xox[abpr]-[A-Za-z0-9-]{10,}\b/g),
  key("google_api_key", /AIza[0-9A-Za-z_-]{30,}\b/g),
  // What Google AI Studio makes since May 2026: about 50 characters after the
  // dot, a length Google doesn't document.
  key("google_api_key", /AQ\.[A-Za-z0-9_-]{30,}/g),
  // A user's or, with one more letter (`ya29.c.`), a service account's.
  key("google_oauth_token", /ya29\.(?:[a-z]\.)?[A-Za-z0-9_-]{20,}/g),
  key("neon_key", /npg_[A-Za-z0-9]{8,}\b/g),
  key("pat_token", /pat_[A-Za-z0-9_-]{16,}\b/g),
  key("square_token", /sq0[a-z]{3}-[A-Za-z0-9_-]{16,}\b/g),
  key("dotted_token", /token\.[A-Za-z0-9_-]{20,}\b/g),
  key("npm_token", /npm_[A-Za-z0-9]{36}\b/g),
  key("huggingface_token", /hf_[A-Za-z0-9]{30,}\b/g),
  key("pypi_token", /pypi-[A-Za-z0-9_-]{50,}/g),
  key("sendgrid_key", /SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g),
  key("linear_key", /lin_(?:api|oauth)_[A-Za-z0-9]{20,}\b/g),
  key("shopify_token", /shp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g),
  key("doppler_token", /dp\.(?:st|ct|sa|scim|audit|pt)\.[A-Za-z0-9_-]{20,}/g),
  key("sentry_token", /sntr[ysu]_[A-Za-z0-9_=+/.-]{20,}/g),
  key("age_secret_key", /AGE-SECRET-KEY-1[0-9A-Z]{58}\b/g),
  key("telegram_bot_token", /\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g),
  key(
    "slack_webhook",
    /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+/g,
  ),
  key(
    "discord_webhook",
    /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g,
  ),
  key("jwt", /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g),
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
  let out = text;
  for (const detector of DETECTORS) {
    out = detector.run(out, opts, () => addFinding(counts, detector.type));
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
