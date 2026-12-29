import { cloudJson } from "../../platform/cloud/request";

/** A notice from the cloud (workers/cloud/files/sharing/inbox.ts Notice): `path`, a file's address, opens it when tapped. */
export interface CloudNotice {
  app: string;
  title: string;
  body?: string;
  at: number;
  /** One notice per key: a newer one takes its place, and a push's notification closes once its notice is gone (src/lib/push.ts). */
  key?: string;
  path?: string;
  /** Alto's line for an app the person never answered about notifications: what it sent shows once they allow it. */
  held?: true;
  /** Alto's own words, not the app's. */
  own?: true;
  /** The invite it is about, to answer it here. */
  invite?: { app: string; id: string };
  /** What somebody typed, which stands apart from Alto's words. */
  said?: { label: string; text: string }[];
  /** What an admin of Alto changed, first until the person puts it away. */
  unseen?: true;
}

export const notifications = async (): Promise<CloudNotice[]> => (await noticesNow()).notifications;
/** With until when they were looked at: one after `read` is new. */
export const noticesNow = (): Promise<{ notifications: CloudNotice[]; read?: number }> => cloudJson("/notifications");
/** The person looked at their notices up to this one. */
export const readNotices = (at: number): Promise<unknown> => cloudJson("/notifications/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at }) });
/** The person put it away: it goes from all their devices. */
export const dropNotice = ({ app, at, key, held }: CloudNotice): Promise<unknown> => cloudJson("/notifications", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ app, at, key, held }) });
