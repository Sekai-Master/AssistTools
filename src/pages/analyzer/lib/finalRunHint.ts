import type { CalculationResultV6 } from "./calculator";
import { MAX_SCORE_CLIP, MAX_SEARCH_BONUS_10X, SCORE_STEP, maxScoreNOf } from "./constants";
import { type FinalRunPlan, finalRunSearchedMaxBonus, planFinalRun } from "./finalRun";
import type { FinalRunAnyRequest } from "./finalRunAnySong";

/**
 * ラストプレイ「希望Ptを稼ぐ」で希望Pt が組めないときの案内（2026-12-20）。
 *
 * planFinalRun はボーナスを 0〜今のボーナス（0.5% 刻み）、スコアを 0〜スコア上限で探す。
 * 組めないときに変えられるのはこの 2 つなので、それぞれを探索の上限まで広げて答えを出す:
 *   - ボーナス: 1000%（MAX_SEARCH_BONUS_10X）まで。今のスコア上限のまま組める最小のボーナス
 *   - スコア上限: 3,000,000（MAX_SCORE_CLIP）まで。今のボーナスのまま組める最小の上限（20,000 点刻み）
 * どちらか一方で組めるならその値を、一方だけでは組めず両方なら両方を、両方を上限にしても
 * 組めないならその事実だけを返す。数字はすべて planFinalRun の結果から出す。
 *
 * ## 探索は基礎点ごとに 1 回
 *
 * 基礎点ごとに planFinalRun(pt, 基礎点, 1000%, 3,000,000 の係数) を 1 回だけ回し、出た組を
 * 「ボーナス ≤ ◯・スコア係数 ≤ ◯」で絞って答える。planFinalRun は (ボーナス, LB, スコア係数) の
 * 全探索なので、上限を下げて直接呼んだ結果は、広く探した結果をその上限で絞ったものと同じになる
 * （finalRunHint.test.ts で、上限を変えて直接呼んだ結果と照合して縛っている）。
 *
 * ## 重さ
 *
 * 「曲は問わない」の全基礎点（28 種類）では、ボーナス 1000%・スコア上限 3,000,000 の探索が
 * 希望Pt によって 0.1〜0.8 秒かかる（2026-12-20、手元の PC で計測）。UI は「曲は問わない」と同じ
 * searchFinalRunAnyInChunks で 1 基礎点ずつ区切って回す（useFinalRunHint）。
 */

/** 案内のために探すボーナスの上限（%）。planFinalRun の探索上限と同じ 1000%。 */
export const HINT_SEARCH_BONUS = MAX_SEARCH_BONUS_10X / 10;

/** 案内のために探すスコア係数の上限。スコア上限の内部の上限 3,000,000 の係数（150）。 */
export const HINT_SEARCH_MAX_SCORE_N = maxScoreNOf(MAX_SCORE_CLIP);

export type FinalRunHint =
  /** ボーナスを上げるか、スコア上限を上げれば組める。一方では組めないときはその側が null（両方 null にはならない）。 */
  | { kind: "either"; bonus: number; maxScore: number | null }
  | { kind: "either"; bonus: null; maxScore: number }
  /** 一方だけでは組めず、両方を上げれば組める。 */
  | { kind: "both"; bonus: number; maxScore: number }
  /** ボーナス 1000%・スコア上限 3,000,000 にしても組めない。 */
  | { kind: "none" };

/** 案内を出す場面か: Step② は組めたが、ラストプレイの 1 回で希望Pt をちょうど取れる組が無い。 */
export function isFinalRunOnlyFailure(result: CalculationResultV6): boolean {
  return (
    !result.isVerified &&
    result.liveAdjustment.status === "OK" &&
    result.finalRunPt > 0 &&
    result.finalRunPlans.length === 0
  );
}

/**
 * 案内のための探索条件。「曲は問わない」の区切って回す探索（searchFinalRunAnyInChunks）に
 * そのまま渡せる形にしてある（ボーナスとスコア係数を探索の上限にしただけ）。
 */
export function finalRunHintRequest(pt: number, basePoints: readonly number[]): FinalRunAnyRequest {
  return { pt, bonus: HINT_SEARCH_BONUS, maxScoreN: HINT_SEARCH_MAX_SCORE_N, basePoints };
}

const scoreNOf = (plan: FinalRunPlan) => plan.minScore / SCORE_STEP;

function minOf(values: readonly number[]): number | null {
  return values.reduce<number | null>((min, v) => (min === null || v < min ? v : min), null);
}

/**
 * 探索の上限まで広げて集めた組（全基礎点ぶん）から、案内を出す。
 * 今の条件（ボーナス・スコア係数の上限）で組める組があれば null（案内しない）。
 */
export function finalRunHintFrom(
  plans: readonly FinalRunPlan[],
  current: { bonus: number; maxScoreN: number }
): FinalRunHint | null {
  // planFinalRun が今のボーナスで探す上限（0.5% 刻みに切り下げ・1000% で頭打ち）と同じ物差し
  const bonusLimit = finalRunSearchedMaxBonus(current.bonus);
  const underCap = plans.filter((p) => scoreNOf(p) <= current.maxScoreN);
  const underBonus = plans.filter((p) => p.bonus <= bonusLimit);
  if (underCap.some((p) => p.bonus <= bonusLimit)) return null;

  const bonus = minOf(underCap.map((p) => p.bonus));
  const scoreN = minOf(underBonus.map(scoreNOf));
  const maxScore = scoreN === null ? null : scoreN * SCORE_STEP;
  if (bonus !== null) return { kind: "either", bonus, maxScore };
  if (maxScore !== null) return { kind: "either", bonus: null, maxScore };
  // 一方だけでは組めない。ボーナスを一番低くできる組を選び、その組で要るスコア上限を添える
  const bothBonus = minOf(plans.map((p) => p.bonus));
  if (bothBonus === null) return { kind: "none" };
  const bothScoreN = minOf(plans.filter((p) => p.bonus <= bothBonus).map(scoreNOf)) ?? HINT_SEARCH_MAX_SCORE_N;
  return { kind: "both", bonus: bothBonus, maxScore: bothScoreN * SCORE_STEP };
}

/** まとめて回す版（テスト・計測用）。UI は useFinalRunHint で同じ探索を区切って回す。 */
export function planFinalRunHint(
  pt: number,
  basePoints: readonly number[],
  current: { bonus: number; maxScoreN: number }
): FinalRunHint | null {
  const plans = basePoints.flatMap((b) => planFinalRun(pt, b, HINT_SEARCH_BONUS, HINT_SEARCH_MAX_SCORE_N));
  return finalRunHintFrom(plans, current);
}

/** 1,100,000 → 「110 万」。スコア上限は 20,000 点刻みなので万で割り切れる。 */
const toMan = (score: number) => `${score / 10_000} 万`;

/**
 * 組めるようにする手段を 1 つずつ（どれも「〜する」で終わる句）。空なら、探した範囲（ボーナス・スコア上限）では組めない。
 * 別の手段（マイセカイなど）を案内に足すときは、ここに 1 項目足す。
 */
export function finalRunHintWays(hint: FinalRunHint): string[] {
  switch (hint.kind) {
    case "either":
      return [
        ...(hint.bonus !== null ? [`ボーナス ${hint.bonus}% 以上にする`] : []),
        ...(hint.maxScore !== null ? [`スコア上限を ${toMan(hint.maxScore)}に上げる`] : []),
      ];
    case "both":
      return [`ボーナス ${hint.bonus}% 以上にして、スコア上限を ${toMan(hint.maxScore)}に上げる`];
    case "none":
      return [];
  }
}

/**
 * 「着地できません」の枠の 2 行目の文。組める手段を肯定の形で並べるだけにする（ほかの手段を否定する言い方をしない）。
 * @param anySong ラストプレイを「曲は問わない」で計算したか（組めないときの言い方だけが変わる）
 */
export function finalRunHintSentence(hint: FinalRunHint, pt: number, anySong: boolean): string {
  const head = `ラストプレイの ${pt.toLocaleString()} Pt は、`;
  const ways = finalRunHintWays(hint);
  if (ways.length === 0) {
    // 探した範囲での事実だけを言う
    return `${head}${anySong ? "どの基礎点の曲でも" : "この曲では"}、ボーナスやスコア上限を変えても組めません。`;
  }
  return `${head}${ways.join("か、")}と組めます。`;
}
