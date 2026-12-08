import { afterEach, beforeEach } from "vitest";

/**
 * 呼んだ describe の間だけ、触るだけの端末（スマホ）として描く（「次の回復まで」がドラムになる）。
 * jsdom には matchMedia が無く、無いと PC 扱い（useTouchOnly が false。欄＋スライダー）。
 * 視差軽減も「オン」と答える（前の jsdom と同じく、ドラムはなめらかに回さずに置く）。
 */
export function asTouchOnlyDevice() {
  let saved: typeof window.matchMedia | undefined;
  beforeEach(() => {
    saved = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("pointer: coarse") || query.includes("reduce"),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    if (saved) window.matchMedia = saved;
    else delete (window as { matchMedia?: unknown }).matchMedia;
  });
}
