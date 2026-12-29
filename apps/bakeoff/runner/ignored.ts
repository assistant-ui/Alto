/**
 * What the runner never keeps of a run's folder, beyond the run's own .gitignore files: the dependencies, build output
 * and caches an agent (or a base's setup) makes without always ignoring them, as git's excludes file. One list for
 * collect.mjs (what a run built) and setup.mjs (what a base's setup changed), which take it as an argument.
 */
export const IGNORED = ["node_modules/", ".pnpm-store/", ".npm/", "dist/", "build/", ".next/", ".turbo/", ".cache/", ".venv/", "__pycache__/", "target/", "*.log", ".DS_Store"];
