/**
 * 入力画面の答えの検証と、答えの一覧に出す短い文。
 *
 * ★ 検証の文言と条件は、聞く場所が変わっても計算するボタンのときと同じ（2026-12-20 Nori）。
 *   handleCalc と、開始・質問の「決定」・保存の読み込みが、すべてこの関数を通る。
 */
import { parseAmount } from "../lib/inputParsing";
import { earnFinalPtError } from "../lib/lastPlay";
import type { AnalyzerAnswers } from "./answerStorage";

/**
 * 答えを計算に通せるか。通せなければ利用者に見せる文を返す。
 * @param lastPlay false なら希望Pt（ラストプレイの答え）を見ない。開始を押した時点ではまだ聞いていないため。
 */
export function answersError(a: AnalyzerAnswers, { lastPlay = true }: { lastPlay?: boolean } = {}): string | null {
  const c = parseAmount(a.current);
  const tv = parseAmount(a.target);
  const tal = parseAmount(a.talent);
  const bon = parseAmount(a.bonus, true);
  if (tv <= c) return "目標ポイントは現在ポイントより大きくしてください。";
  if (!Number.isFinite(tal) || tal < 0) return "総合力は0以上で入力してください。";
  if (!Number.isFinite(bon) || bon < 0 || bon > 1000) return "イベントボーナスは0〜1000%で入力してください。";
  // 希望Ptの入力バリデーションは「希望Ptを稼ぐ」モードのときだけ意味を持つ（弱点5）。
  if (lastPlay && a.lastPlayMode === "earn") return earnFinalPtError(a.finalText, tv - c);
  return null;
}

const NOT_SET = "未入力";

/** 整数の欄を「12,345,678」の形で。空欄は「未入力」。 */
export function formatIntAnswer(raw: string): string {
  return raw.trim() === "" ? NOT_SET : parseAmount(raw).toLocaleString("ja-JP");
}

export function bonusSummary(a: AnalyzerAnswers): string {
  return a.bonus.trim() === "" ? NOT_SET : `${parseAmount(a.bonus, true)}%`;
}

/**
 * マイセカイの要約（試作 V3 の決まり）。390px で 1 行に収めるため、ブーストなしのときは「総合力」を省く。
 */
export function mySekaiSummary(a: AnalyzerAnswers): string {
  if (!a.useMySekai) return "使わない";
  const power = formatIntAnswer(a.talent);
  return a.boost ? `使う（総合力 ${power}）` : `使う（${power}・ブーストなし）`;
}

export function lastPlaySummary(a: AnalyzerAnswers): string {
  if (a.lastPlayMode === "scoreZero") return "スコア0でクリア";
  if (a.lastPlayMode === "earn") return `希望Ptを稼ぐ（${parseAmount(a.finalText).toLocaleString("ja-JP")} Pt）`;
  return "指定しない";
}

/** 詳細（スコア上限）の要約。計算と同じく 0 以下・空欄は既定。 */
export function detailSummary(a: AnalyzerAnswers): string {
  const ms = parseAmount(a.maxScore);
  return ms > 0 ? ms.toLocaleString("ja-JP") : "既定";
}

/**
 * 計算に効く中身だけを取り出す。書き方の違い（カンマの有無）や、計算に使われない欄
 * （マイセカイを使わないときの総合力、指定しないときの希望Pt など）の違いは同じとみなす。
 */
function meaning(a: AnalyzerAnswers) {
  const earn = a.lastPlayMode === "earn";
  const songUsed = a.lastPlayMode === "scoreZero" || (earn && !a.lastPlayAnySong);
  const ms = parseAmount(a.maxScore);
  return [
    parseAmount(a.current),
    parseAmount(a.target),
    parseAmount(a.bonus, true),
    a.useMySekai,
    a.useMySekai ? parseAmount(a.talent) : null,
    a.useMySekai ? a.boost : null,
    ms > 0 ? ms : 0,
    a.lastPlayMode,
    earn ? parseAmount(a.finalText) : null,
    earn ? a.lastPlayAnySong : null,
    songUsed ? a.lastPlaySongId : null,
  ];
}

/** 2 つの答えが、計算にとって同じか（前回の結果がいまの答えのものかの判定に使う）。 */
export function sameAnswers(a: AnalyzerAnswers, b: AnalyzerAnswers): boolean {
  return JSON.stringify(meaning(a)) === JSON.stringify(meaning(b));
}
