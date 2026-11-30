/**
 * カード・イベントの派生データ（public/CardDatas/*.json）を書き出す前の、generatedAt の据え置き。
 *
 * ★ なぜ要るか: generatedAt は毎回ビルド時刻が入るので、中身が同じでも毎回ファイルが変わり、
 *   毎回コミット → 毎回 Pages にデプロイしていた（2026-10-31〜11-30 の 66 回のうち 54 回は generatedAt だけの差）。
 *   Worker から 1 日 5 回起動するようにした（workers/border/src/dispatch.ts）ので、据え置かないとデプロイの枠を食う。
 *
 * 規則:
 * - generatedAt 以外が前回の本文と 1 バイトも違わなければ、前回の本文をそのまま使う（＝差分なし）
 * - 1 ファイルでも違えば、全ファイルを今回の generatedAt で書く（4 ファイルは同じ generatedAt を持つ。
 *   フッターの「データ更新」は cards.json の generatedAt を読むので、bonuses.json だけ変わった回も日付が動く）
 *
 * ＝ generatedAt の意味は「最後に取り込みを走らせた時刻」から「最後に中身が変わった取り込みの時刻」に変わる（2026-11-30）。
 */

/** 本文から generatedAt を読む。読めなければ null。 */
function generatedAtOf(text) {
  if (typeof text !== "string") return null;
  try {
    const v = JSON.parse(text)?.generatedAt;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * @param files { [ファイル名]: 書き出す中身（generatedAt は今回の時刻） }
 * @param previous { [ファイル名]: 前回の本文 | null（無い・読めない） }
 * @returns texts（書き出す本文）と changed（前回から中身が変わったか。false なら texts は前回の本文そのもの）
 */
export function settleGeneratedAt(files, previous) {
  const names = Object.keys(files);
  const unchanged = names.every((name) => {
    const prevText = previous?.[name];
    const prevAt = generatedAtOf(prevText);
    if (prevAt == null) return false;
    // スプレッドで上書きしても generatedAt の並びの位置は変わらないので、中身が同じなら本文も同じになる
    return JSON.stringify({ ...files[name], generatedAt: prevAt }) === prevText;
  });
  const texts = Object.fromEntries(
    names.map((name) => [name, unchanged ? previous[name] : JSON.stringify(files[name])]),
  );
  return { texts, changed: !unchanged };
}
