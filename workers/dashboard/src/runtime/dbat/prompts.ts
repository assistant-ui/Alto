import { promptQueue } from "../../lib/prompt-queue";

/**
 * "Connect home.example.com": the host of the file an app opened wants the person first, to sign in there or to let this
 * shell use their account there (its broker said login_required or consent_required), so the app's own calls get no
 * token. Continue's click sends the whole tab to the host's own sign-in (DbatBroker.signIn), never a popup or a frame
 * (Section 7). Being a visit of the host's own, it sets the host's broker cookie; the host sends the tab back to this
 * shell's /accounts, which goes back to the page the person was on (takeConnectReturn), and its broker asks again.
 */
export interface ConnectPrompt {
  id: number;
  /** The host's name. */
  host: string;
  /**
   * login_required, consent_required: the host's broker said so. unreachable: it never spoke here (the browser keeps
   * this page from a host on the person's local network until they allow it, or the host is offline).
   * `blocked`: the browser said no to the local network for this Alto, so only its site settings can change it.
   */
  reason: "login_required" | "consent_required" | "unreachable";
  blocked?: boolean;
  /** Continue: run from its own click (the browser's local network question needs one). */
  go: () => void;
  answer: (went: boolean) => void;
}
export const connectPrompts = promptQueue<ConnectPrompt>();
export const currentConnectPrompt = connectPrompts.current;
export const onConnectPrompts = connectPrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerConnectPrompt = connectPrompts.answer;
