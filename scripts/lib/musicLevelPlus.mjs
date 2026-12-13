/**
 * 譜面のレベルの「+」表示（ゲームの v7.2.0、2026-12-11 から。MASTER と APPEND の一部に「31+」のように付く）。
 *
 * ★ + は表示だけ。公式の説明は「スコア・ミッション・抽選範囲などは数値を参照し、+ 表示による仕様への影響は無い」。
 *   playLevel は数のまま残し、+ は別の欄に持つ（31+ は Lv31 の範囲に入る）。並べ替え・絞り込み・計算は数だけを見る。
 * ★ マスタ（musicDifficulties.json）の isPlus は boolean。欄が無い行もある（false 扱い）。
 * ★ 配信データには **+ の譜面にだけ** 欄を書く（偽の欄は書かない。transformedMusics.json はほぼ全ツールが読むので軽く保つ）。
 *   読む側は、欄が無ければ + なしとして扱う（src/pages/ranking/useRankingMusics.ts・src/pages/bingo/useBingoMusics.ts）。
 * ★ 足す欄は、どちらの配信データでもオブジェクトの**最後**に置く（refresh-music-data.js）。
 */

/** transformedMusics.json に + の欄を持たせる難易度と、その欄の名前（レベルの欄 expertLevel・masterLevel・appendLevel と対）。 */
const PLUS_FIELD = { expert: "expertPlus", master: "masterPlus", append: "appendPlus" };

/** マスタの 1 行が + の譜面か。isPlus が true で、レベルが正の数の行だけ。 */
export function isPlusChart(row) {
  return (
    row?.isPlus === true && typeof row.playLevel === "number" && Number.isFinite(row.playLevel) && row.playLevel > 0
  );
}

/** musicScoreData.json の難易度ごとの欄に足す分。+ の譜面だけ { isPlus: true }、ほかは {}（欄を書かない）。 */
export function levelPlusField(row) {
  return isPlusChart(row) ? { isPlus: true } : {};
}

/**
 * transformedMusics.json の曲に足す分（難易度 → マスタの行）。+ の譜面がある難易度だけ { masterPlus: true } などを返す。
 * EXPERT は 2026-12 時点で + の譜面が無いが、レベルの欄（expertLevel）があるので同じ形で持つ。
 */
export function levelPlusFields(byDifficulty) {
  const d = byDifficulty ?? {};
  return Object.fromEntries(
    Object.entries(PLUS_FIELD)
      .filter(([difficulty]) => isPlusChart(d[difficulty]))
      .map(([, field]) => [field, true])
  );
}
