/** Grace window after iframe removal so cross-process `pagehide` writes (`alto:backend`, `alto:live-file`) finish before ports close. */
const PAGEHIDE_FLUSH_MS = 1500;

export type FramePorts = ReturnType<typeof framePorts>;

export function framePorts() {
  const pending = new Set<MessagePort>();
  const writes: (() => void)[] = [];

  // A frame can close or start a different build while its file or capability is still opening.
  async function connect<T>(port: MessagePort, prepare: () => Promise<T> | T, serve: (ready: T) => void) {
    pending.add(port);
    try {
      const ready = await prepare();
      if (pending.has(port)) serve(ready);
    } catch (error) {
      if (pending.has(port)) port.close();
      throw error;
    } finally {
      pending.delete(port);
    }
  }

  // A call leaves the set when it ends (`ended`), so a tab kept open doesn't keep every past call.
  const capPorts = new Set<() => void>();
  const capability = (serve: (ended: () => void) => () => void) => {
    const stop = serve(() => capPorts.delete(stop));
    capPorts.add(stop);
  };
  const stopCalls = () => {
    for (const port of pending) port.close();
    pending.clear();
    const all = [...capPorts];
    capPorts.clear();
    for (const close of all) close();
  };

  return {
    connect,
    capability,
    busy: () => capPorts.size > 0,
    data(close: () => void) {
      writes.push(close);
    },
    reset() {
      stopCalls();
      for (const close of writes.splice(0)) close();
    },
    stopCalls,
    flushWrites() {
      const flushing = writes.splice(0);
      if (flushing.length) {
        setTimeout(() => {
          for (const close of flushing) close();
        }, PAGEHIDE_FLUSH_MS);
      }
    },
  };
}
