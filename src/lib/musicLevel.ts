/**
 * 譜面のレベルの表示（「31」「31+」）。
 *
 * ★ ゲームの v7.2.0（2026-12-11）から、MASTER と APPEND の一部の譜面のレベルに「+」が付く。
 *   公式の説明は「スコア・ミッション・抽選範囲などは数値を参照し、+ 表示による仕様への影響は無い」。
 *   + は**表示だけ**に使い、並べ替え・絞り込み・レベルの範囲・計算は数（playLevel など）のまま扱う（31+ は Lv31 の範囲に入る）。
 * ★ + の欄は配信データの別の欄（musicScoreData.json の isPlus、transformedMusics.json の masterPlus など。
 *   scripts/lib/musicLevelPlus.mjs）。レベルを利用者に見せる所は、ここを通して文字にする。
 */
export function levelText(level: number, plus?: boolean): string {
  return plus === true ? `${level}+` : String(level);
}
