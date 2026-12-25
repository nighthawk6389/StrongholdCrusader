import { packModel } from './models';

/** Builds detailed models off the main thread. */
const scope = self as unknown as { postMessage(d: unknown, t: Transferable[]): void; onmessage: ((e: MessageEvent<string[]>) => void) | null };
scope.onmessage = (e) => {
  for (const name of e.data) {
    const d = packModel(name);
    scope.postMessage(d, [d.index.buffer as ArrayBuffer, ...d.attributes.map((a) => a.array.buffer as ArrayBuffer)]);
  }
};
