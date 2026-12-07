/** プロセカ6ユニットのキー。各ツールページのテーマ色に使う。 */
export type UnitKey = "vs" | "ln" | "mmj" | "vbs" | "wxs" | "n25";

/** ユニットキー → CSS変数（index.css の @theme で定義済み）。 */
export const UNIT_COLOR_VAR: Record<UnitKey, string> = {
  vs: "var(--color-vs)",
  ln: "var(--color-ln)",
  mmj: "var(--color-mmj)",
  vbs: "var(--color-vbs)",
  wxs: "var(--color-wxs)",
  n25: "var(--color-n25)",
};

/**
 * ユニット色を**文字に**使うときの色（index.css の --color-*-text）。4.5:1 以上で、どの大きさの文字にも使える。
 * 地のユニット色は不可侵なので、明所で読めないユニットだけ文字の側を暗くしてある（2026-12-07 Nori 決定）。
 */
export const UNIT_TEXT_VAR: Record<UnitKey, string> = {
  vs: "var(--color-vs-text)",
  ln: "var(--color-ln-text)",
  mmj: "var(--color-mmj-text)",
  vbs: "var(--color-vbs-text)",
  wxs: "var(--color-wxs-text)",
  n25: "var(--color-n25-text)",
};

/** 大きい文字（24px 以上、太字なら 18.66px 以上）だけに使ってよい文字色。3:1 以上。 */
export const UNIT_TEXT_LG_VAR: Record<UnitKey, string> = {
  vs: "var(--color-vs-text-lg)",
  ln: "var(--color-ln-text-lg)",
  mmj: "var(--color-mmj-text-lg)",
  vbs: "var(--color-vbs-text-lg)",
  wxs: "var(--color-wxs-text-lg)",
  n25: "var(--color-n25-text-lg)",
};

/**
 * イベント（D1 の events.unit・ゲームのマスタの名前）→ サイトのユニットのキー。
 * 混合（none）はどこにも当てない。呼ぶ側がバーチャル・シンガーの色に落とす。
 */
export const EVENT_UNIT_KEY: Record<string, UnitKey> = {
  light_sound: "ln",
  idol: "mmj",
  street: "vbs",
  theme_park: "wxs",
  school_refusal: "n25",
  piapro: "vs",
};

/** イベントのユニットの色。表に無い名前（混合など）はバーチャル・シンガーの色。 */
export function eventUnitColor(unit: string): string {
  const key = Object.hasOwn(EVENT_UNIT_KEY, unit) ? EVENT_UNIT_KEY[unit] : "vs";
  return UNIT_COLOR_VAR[key];
}

export const UNIT_LABEL: Record<UnitKey, string> = {
  vs: "VIRTUAL SINGER",
  ln: "Leo/need",
  mmj: "MORE MORE JUMP!",
  vbs: "Vivid BAD SQUAD",
  wxs: "ワンダーランズ×ショウタイム",
  n25: "25時、ナイトコードで。",
};

/**
 * ユニット色の帯に載せる文字色。
 *
 * ★ **MORE MORE JUMP! の緑だけは白文字が読めない。** #88dd44 に白は約1.9:1 で、
 *   4.5:1 どころか大きな文字の 3:1 にも届かない。ユニット色そのものは不可侵
 *  （docs/porting/design.md）なので、**色ではなく載せる文字の側を変える**。
 *   影も要らない ── 暗い文字に黒い影を敷いても輪郭が濁るだけ。
 */
export const UNIT_TITLE_INK: Record<UnitKey, { ink: string; shadow: string }> =
  {
    vs: { ink: "#fff", shadow: "0 1px 2px rgba(0,0,0,0.32)" },
    ln: { ink: "#fff", shadow: "0 1px 2px rgba(0,0,0,0.32)" },
    mmj: { ink: "#1d3b06", shadow: "none" },
    vbs: { ink: "#fff", shadow: "0 1px 2px rgba(0,0,0,0.32)" },
    wxs: { ink: "#fff", shadow: "0 1px 2px rgba(0,0,0,0.32)" },
    n25: { ink: "#fff", shadow: "0 1px 2px rgba(0,0,0,0.32)" },
  };

/**
 * ページや枠のテーマをユニットに合わせるときに置く CSS 変数の一式。
 *
 * ★ **--unit-color を置く所では必ずこれを使う。** 文字用の色（--unit-text）や帯の文字色（--unit-ink）を
 *   :root で var(--unit-color) から作っても、子で --unit-color を差し替えた所には追随しない
 *  （var() は宣言された要素で解決される）。差し替える所で一緒に置くしかない。
 */
export function unitVars(unit: UnitKey): Record<string, string> {
  return {
    "--unit-color": UNIT_COLOR_VAR[unit],
    "--unit-text": UNIT_TEXT_VAR[unit],
    "--unit-text-lg": UNIT_TEXT_LG_VAR[unit],
    "--unit-ink": UNIT_TITLE_INK[unit].ink,
    "--unit-ink-shadow": UNIT_TITLE_INK[unit].shadow,
  };
}
