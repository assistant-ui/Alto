// isomorphic-git reads a global Buffer, as Node has; browsers have none.
// Imported first, before anything that loads isomorphic-git.
import { Buffer } from "buffer";

(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
