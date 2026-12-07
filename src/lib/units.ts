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

/** 白文字の輪郭を締める影。暗い文字のときは消す（暗い文字に黒い影を敷いても輪郭が濁るだけ）。 */
const WHITE_SHADOW = "0 1px 2px rgba(0,0,0,0.32)";
/** 明所は白・暗所は暗い文字、のユニットの影。text-shadow 全体は light-dark() にできないので色の所だけ切り替える。 */
const WHITE_IN_LIGHT_SHADOW = "0 1px 2px light-dark(rgba(0,0,0,0.32), transparent)";

/**
 * ユニット色の地に載せる文字色（--unit-ink）。見出しの帯（.unit-title）・ボタン（.neu-cta）・
 * 選択中（.neu-selected）・セグメントのつまみ（.seg-thumb）・ユニット色の札（.on-unit）で使う。
 *
 * ★ **明るいユニット色には白文字が読めない。** MMJ の緑 #88dd44 に白は約 1.7:1。ユニット色そのものは不可侵
 *  （docs/porting/design.md）なので、**色ではなく載せる文字の側を変える**。
 *
 * Nori の決定（2026-12-07）は「地の色は変えず文字の側を替える。白で足りるユニットは白のまま」まで。
 * 次の線引きは、それを数値にするために実装の側で決めたもの（Nori の言葉ではない）: 明所・暗所ごとに、
 * ボタンのグラデーションの両端（.neu-cta・.neu-selected）と平らな地の 5 色に対する比の最小を見る。白が 4.5:1 に
 * 届けば白。届かなければ、**暗い文字に替えれば 4.5:1 に届くときだけ**暗い文字にする（どちらも届かなければ白のまま）。
 * 計算と表は docs/porting/design.md の 2 節。units.test.ts が同じ式で守る。
 *   - VS・MMJ・WxS: 明所も暗所も暗い文字（白は 1.4〜2.0、暗い文字は 5.07〜6.78）
 *   - Leo/need・VBS・25時: 明所は白（4.35・3.79・4.55。Leo/need と VBS は黒でも 3.06・4.08 で届かない）、
 *     暗所は暗い文字（暗所の地は明度を上げてあるので、白は 2.4〜2.6 に落ちる）
 */
export const UNIT_TITLE_INK: Record<UnitKey, { ink: string; shadow: string }> =
  {
    vs: { ink: "#063b35", shadow: "none" },
    ln: { ink: "light-dark(#fff, #0b1240)", shadow: WHITE_IN_LIGHT_SHADOW },
    mmj: { ink: "#1d3b06", shadow: "none" },
    vbs: { ink: "light-dark(#fff, #3d0016)", shadow: WHITE_IN_LIGHT_SHADOW },
    wxs: { ink: "#3d2400", shadow: "none" },
    n25: { ink: "light-dark(#fff, #22102a)", shadow: WHITE_IN_LIGHT_SHADOW },
  };

/** ユニット色ではない地（/ranking の難易度の色など）に白文字を載せるときの一式。 */
export const WHITE_INK_VARS: Record<string, string> = {
  "--unit-ink": "#fff",
  "--unit-ink-shadow": WHITE_SHADOW,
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
