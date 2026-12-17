// Removing an installed app as the person asked, from Home's Remove or an app that can no longer open: one path for
// both. Each remove's time goes to the shell's perf reports, whole ("remove app") and step by step ("remove app: load"),
// in fixed words and times only; a slow one (5 s or more) is filed as remove-slow, a failed one as remove-failed.
import { fileRemoveFailed, fileShellError, fileShellTiming } from "./error-filing";
import { removeAppWithFiles } from "./live-files";
import { eraseAppData, type EraseMark } from "./sandbox";

/**
 * removeAppWithFiles with the sandbox's erase, timed. `local`: the files on this device its confirm counted
 * (removeAppConfirm). `what` says which remove in the slow and failed reports.
 */
export async function removeAppTimed(appId: string, local: string[] | undefined, what: "an app from Home" | "an app that can no longer open"): Promise<void> {
  const started = performance.now();
  // Each step from its start to the next one's: "check" reads what goes, "records" deletes the app's and its files' rows.
  const marks: [EraseMark | "check" | "records", number][] = [["check", started]];
  const mark = (step: (typeof marks)[number][0]) => marks.push([step, performance.now()]);
  let failed = false;
  try {
    await removeAppWithFiles(appId, async (app) => {
      await eraseAppData(app, mark);
      mark("records");
    }, local);
  } catch (e) {
    failed = true;
    fileRemoveFailed(what, e, Math.round((performance.now() - started) / 1000));
    throw e;
  } finally {
    const ended = performance.now();
    marks.forEach(([step, at], i) => fileShellTiming(`remove app: ${step}`, (marks[i + 1]?.[1] ?? ended) - at));
    fileShellTiming(failed ? "remove app (failed)" : "remove app", ended - started);
    const seconds = Math.round((ended - started) / 1000);
    if (!failed && seconds >= 5) fileShellError("remove-slow", `Removing ${what} took ${seconds} s`);
  }
}
