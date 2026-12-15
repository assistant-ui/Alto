/**
 * A Durable Object's alarm(), with its error logged. A throwing alarm's invocation has no request line, so Workers Logs
 * (and the error cases read from them) name it by its scheduled time alone; the `alarm-error` line names the class and
 * carries the stack. The error is thrown again, so the alarm is retried as before.
 */
export async function loggedAlarm(className: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (e) {
    console.log(JSON.stringify({ src: "appos-cloud", event: "alarm-error", class: className, message: e instanceof Error ? (e.stack ?? e.message) : String(e) }));
    throw e;
  }
}
