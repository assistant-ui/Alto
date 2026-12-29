import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";

/** Which AI key this is, for `user` alone: tells two keys apart (their last four don't: many end alike), and is no use as one. */
export const keyId = async (user: string, key: string): Promise<string> => (await sha256Hex(new TextEncoder().encode(`alto:ai-key\n${user}\n${key}`))).slice(0, 32);
