// The owner's password: what approves a shell on the host's sign-in page. scrypt, and a lockout that grows with
// each wrong answer, since the page is reachable by anyone who can reach the host.
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;
const N = 2 ** 15;
const R = 8;
const P = 1;
const MAXMEM = 64 * 1024 * 1024;
export const MIN_PASSWORD = 8;
/** Tries that wait while another's password is checked: a double click's second, and few enough that a queue stays short. */
const MAX_WAITING = 4;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new Error(`A password is at least ${MIN_PASSWORD} characters.`);
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await scrypt(password, Buffer.from(salt, "base64url"), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * Wrong answers in a row, and when the next try may come: free for the first 5, then 2 s doubling to 15 minutes. One
 * for everyone the host doesn't know (it has one owner), and one for each browser the owner signed in on before
 * (signin.ts guardOf). One check runs at a time: guesses sent together would all pass a check of the count made before any of them finished.
 * The rest wait their turn, so a double click's second try, the one the browser shows, is answered by the password too.
 */
export function lockout(now: () => number = () => performance.now()) {
  let wrong = 0;
  let until = 0;
  let checking = false;
  const waiting: (() => void)[] = [];
  /** The check goes straight to the next in line, so a try that arrives meanwhile can't run beside it. */
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else checking = false;
  };
  return {
    /**
     * Undefined once the caller may check a password, and then holds the one check until it calls wrong() or right();
     * else why it may not, for the page to say.
     */
    async take(): Promise<string | undefined> {
      if (checking) {
        if (waiting.length >= MAX_WAITING) return "Another sign-in is being checked. Try again in a moment.";
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      checking = true;
      const wait = until - now();
      if (wait <= 0) return undefined;
      release();
      return `Too many wrong passwords. Try again in ${Math.ceil(wait / 1000)} s.`;
    },
    wrong() {
      wrong += 1;
      if (wrong > 5) until = now() + Math.min(2_000 * 2 ** (wrong - 6), 15 * 60_000);
      release();
    },
    right() {
      wrong = 0;
      until = 0;
      release();
    },
  };
}
