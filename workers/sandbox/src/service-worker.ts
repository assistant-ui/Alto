import { SW_PATH } from "./config";

const denied = (error: unknown) => error instanceof DOMException && (error.name === "SecurityError" || error.name === "NotAllowedError");

/** A browser may allow workers on the page but withhold them in the app's frame. Check in each window. */
export function serviceWorkers(): ServiceWorkerContainer | undefined {
  try {
    const workers = navigator.serviceWorker;
    return typeof workers?.register === "function" ? workers : undefined;
  } catch (error) {
    if (!denied(error)) throw error;
  }
}

const unavailable = (cause?: unknown) =>
  Object.assign(new Error("This window doesn't allow service workers. Open this page in a regular browser window with service workers enabled.", { cause }), {
    code: "service-worker-unavailable",
  });

/** Fail before reading or storing a bundle when this frame has no way to serve it. */
export function registerAppWorker(): Promise<ServiceWorkerRegistration> {
  const workers = serviceWorkers();
  if (!workers) throw unavailable();
  return register(workers);
}

// Until the first page arrives, the page that registered the worker (boot.ts or companion.ts) may be its only client.
function answerKeepAlive(e: MessageEvent) {
  if (e.data?.type === "alto:keep-alive") (e.source as ServiceWorker | null)?.postMessage(e.data);
}

async function register(workers: ServiceWorkerContainer) {
  try {
    await workers.register(SW_PATH, { scope: "/" });
    workers.addEventListener("message", answerKeepAlive);
    return await workers.ready;
  } catch (error) {
    if (denied(error)) throw unavailable(error);
    // Its script couldn't be read: a TypeError, in some browsers a NetworkError.
    if (error instanceof TypeError || (error instanceof DOMException && error.name === "NetworkError")) throw Object.assign(new Error("The app's page couldn't be read.", { cause: error }), { code: "unreachable" });
    throw error;
  }
}
