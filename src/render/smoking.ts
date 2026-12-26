/** One pull at a cigarette, over and over: hand up, a drag, hand down, smoke out. */
const DRAG_SEC = 5.4;

const smooth = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** How far the hand is on its way to the mouth, `age` seconds after lighting it (0..1). */
export function toMouth(age: number): number {
  const t = age % DRAG_SEC;
  return smooth(t / 0.6) * (1 - smooth((t - 1.7) / 0.7));
}

/** Drawing on it: the end glows. */
export const drawing = (age: number): boolean => age % DRAG_SEC > 0.6 && age % DRAG_SEC < 1.6;
export const breathingOut = (age: number): boolean => age % DRAG_SEC > 2.1 && age % DRAG_SEC < 3;
