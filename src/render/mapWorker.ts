import { pictureOf, type MapAsk } from './mapPreview';

const scope = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; ask: MapAsk }>) => void) | null; postMessage(m: unknown, transfer: Transferable[]): void };

scope.onmessage = (e) => {
  const picture = pictureOf(e.data.ask);
  scope.postMessage({ id: e.data.id, picture }, [picture.pixels.buffer]);
};
