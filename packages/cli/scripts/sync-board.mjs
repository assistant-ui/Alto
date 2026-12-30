// What copied the Board's commands here from assistant-ui/inbox until Dec 30, 2026. This package is where they are
// changed now, and the Board CLI takes its copy from here (inbox's `pnpm sync:alto`): this only says so.
console.error("sync:board is gone: the Board's commands are changed here now, in assistant-ui/alto packages/cli (src, docs), and assistant-ui/inbox takes its copy with pnpm sync:alto. Make your change in this folder and land it.");
process.exit(1);
