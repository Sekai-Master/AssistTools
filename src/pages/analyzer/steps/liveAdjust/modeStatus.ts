import type { CalculationResultV6 } from "../../lib/calculator";
import type { MultiLiveAdjustResult } from "../../lib/multiLiveAdjust";
import type { Step2Answers, Step2Mode } from "./types";

/**
 * Step2（ライブ調整）2モードの「単独で着地できるか」判定（R6 §6-4）。
 *
 * NgPanels.tsx（NG案内・モード切替の提示）と LiveAdjustStep.tsx（footer の
 * 「このステップ完了時」表示）の両方がここから import する。二重実装すると
 * 「footerはOKと出すのにNG案内も出る」のような食い違いが起きるため一本化する。
 */

/**
 * モードA（曲固定・ボーナス選択）が単独で着地できるか。
 *
 * R6でモードAに複数回化（multiA）が入ったので、単発（targetScoreRange /
 * adjustmentPlans）が組めなくても multiA が OK なら着地できる（lib実装結果より）。
 */
export function isModeAOk(live: CalculationResultV6["liveAdjustment"]): boolean {
  if (live.requiredPt === 0) return true;
  const singleOk = !!live.targetScoreRange || (live.adjustmentPlans?.length ?? 0) > 0;
  return singleOk || live.multiA?.status === "OK";
}

/** モードB（曲可変・複数回）が単独で着地できるか。 */
export function isModeBOk(
  live: CalculationResultV6["liveAdjustment"],
  multi: MultiLiveAdjustResult | undefined
): boolean {
  if (live.requiredPt === 0) return true;
  return multi?.status === "OK";
}

/**
 * 答え → モード。答え切っていなければ null。
 * 使う → 曲で合わせる。使わない＋そのまま → 編成で合わせる。
 * 使わない＋変えてもよい → 曲で合わせる（試作のとおり。ボーナスも曲も動かす探索は無いので、
 * 曲を替えて今の編成のままで済む案を出す）。
 */
export function modeOfAnswers(a: Step2Answers): Step2Mode | null {
  if (a.bonus === "use") return "bonusFixed";
  if (a.bonus === "change" && a.song === "keep") return "songFixed";
  if (a.bonus === "change" && a.song === "change") return "bonusFixed";
  return null;
}
