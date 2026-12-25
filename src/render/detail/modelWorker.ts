import { MODEL_NAMES, packModel } from './models';

/** Builds the close-up models off the main thread. */
const post = (self as unknown as { postMessage(d: unknown, t: Transferable[]): void }).postMessage.bind(self);
for (const name of MODEL_NAMES) {
  const d = packModel(name);
  post(d, [d.index.buffer as ArrayBuffer, ...d.attributes.map((a) => a.array.buffer as ArrayBuffer)]);
}
