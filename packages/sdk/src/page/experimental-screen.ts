import type { After, Schema } from "../../../protocol/src/standard-schema.ts";
import { isScreen } from "../../../protocol/src/screens.ts";
import { CloudError } from "./cloud-error.ts";
import { getHello } from "./hello.ts";

type Actions<T> = Record<string, (input: T, ...args: any[]) => unknown>;
type Bound<A> = { [K in keyof A]?: A[K] extends (input: any, ...args: infer P) => infer R ? (...args: P) => R : never };
type Screen<R> = (value: unknown, allow: readonly string[]) => Promise<R>;

/**
 * Declare one view. The app owns its actions. Each gets this view's checked input as its first argument.
 * Render the component with the actions present on this instance. Check access again at the backend.
 */
export function experimentalScreen<S extends Schema, R, A extends Actions<After<S>> = Record<never, never>>(options: {
  input: S;
  actions?: A & Actions<After<S>>;
  render(props: { input: After<S>; actions: Bound<A> }): R;
}): Screen<R> {
  return async (value, allow) => {
    const checked = await options.input["~standard"].validate(value);
    if (checked.issues) {
      const details = checked.issues.map((issue) => issue.message).join("\n");
      throw new CloudError("invalid-input", details.slice(0, 2000));
    }
    const input = checked.value;
    const actions = Object.create(null);
    for (const name of allow) {
      if (options.actions && Object.hasOwn(options.actions, name)) actions[name] = options.actions[name].bind(undefined, input);
    }
    return options.render({ input, actions });
  };
}

/**
 * Open the requested screen once, or the ordinary app when no screen was requested.
 * An invalid request rejects. Websites choose the input, so give it no authority over the app's data.
 */
export async function openScreen<R>(screens: Record<string, Screen<R>>, standalone: () => R): Promise<R> {
  const hello = await getHello().catch((error) => {
    if (error instanceof CloudError && error.code === "no-shell") return undefined;
    throw error;
  });
  if (!hello?.site || hello.screen === undefined) return standalone();
  if (!isScreen(hello.screen)) throw new CloudError("invalid-input", "Check the screen request and its list of allowed actions.");
  const { request, allow = [] } = hello.screen;
  if (!Object.hasOwn(screens, request.screen)) throw new CloudError("unknown-screen", "Choose a screen this app offers.");
  return screens[request.screen](request.input, allow);
}
