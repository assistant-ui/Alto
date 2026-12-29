// The packages an app is built with, as its build lists them (scripts/apps/dependency-list.ts writes it).
/** Where the list is in the bundle. */
export const DEPENDENCIES_PATH = "_alto/dependencies.json";
export interface Dependency {
  name: string;
  version: string;
}
const MAX = 500;
/** The list as a build has it, or undefined when it isn't one: any app can put a file there. */
export function parseDependencies(text: string): Dependency[] | undefined {
  try {
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return undefined;
    return list
      .slice(0, MAX)
      .filter((d): d is Dependency => typeof d?.name === "string" && typeof d.version === "string")
      .map(({ name, version }) => ({ name: name.slice(0, 214), version: version.slice(0, 64) }));
  } catch {
    return undefined;
  }
}
