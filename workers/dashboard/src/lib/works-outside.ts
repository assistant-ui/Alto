/** Whether a build works with a service outside Alto: it lists hosts, or uses connections. Its files may hold keys to it, so none is exported (workers/cloud/identity/accounts/export.ts). */
export const worksOutside = (build: { network?: "public" | readonly string[]; connections?: unknown }): boolean => !!build.network?.length || !!build.connections;
