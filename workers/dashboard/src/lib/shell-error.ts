/** The shell's own errors, each a class of this one: they are told apart by class and code, and a signed-out report by this name (error-reports.ts "own-error"). */
export class ShellError extends Error {
  override name = "AltoError";
}
