// The old Inbox's LiveWorker, closed: its SQLite stays as it is, and nothing here reads or writes it.
import { DurableObject } from "cloudflare:workers";

export class Inbox extends DurableObject {
  fetch(): Response {
    return new Response(null, { status: 204 });
  }
}
