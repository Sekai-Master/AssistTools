import { useEffect, useMemo, useState } from "react";
import type { CalculationResultV6 } from "./lib/calculator";
import { maxScoreNOf } from "./lib/constants";
import type { FinalRunPlan } from "./lib/finalRun";
import { type FinalRunAnyRequest, searchFinalRunAnyInChunks } from "./lib/finalRunAnySong";
import {
  type FinalRunHint,
  finalRunHintFrom,
  finalRunHintRequest,
  isFinalRunOnlyFailure,
} from "./lib/finalRunHint";

/**
 * ラストプレイ「希望Ptを稼ぐ」で希望Pt が組めないときの案内（lib/finalRunHint.ts）を、
 * 組めない結果が出たときだけ 1 回探す。
 *
 * - 探すのは「着地できません」をラストプレイのせいで出すときだけ（Step② が組めない・組めている・
 *   ラストプレイが「希望Ptを稼ぐ」でない、のどれでも探さない）。
 * - 探索は「曲は問わない」と同じ searchFinalRunAnyInChunks で 1 基礎点ずつ区切って回す
 *   （曲は問わないの全基礎点では 1 秒近くかかる希望Pt があるため。曲を選んだときは 1 基礎点で 1 区切り）。
 * - 同じ条件の間は探し直さない。条件が替われば前の探索を打ち切る。
 */

export type FinalRunHintState =
  | { status: "searching" }
  /** hint が null なのは、今の条件で組めた（案内しない）とき。 */
  | { status: "done"; hint: FinalRunHint | null };

export function useFinalRunHint(args: {
  /** 警告に渡す結果（曲は問わないなら採択後の結果）。まだ出していないなら null。 */
  result: CalculationResultV6 | null;
  /** ラストプレイが「希望Ptを稼ぐ」か。 */
  earn: boolean;
  /** 計算に使ったボーナス（%）。 */
  bonus: number;
  /**
   * 曲は問わないときの基礎点（全曲ぶん）。曲を選んだときは null（その曲の基礎点 1 つで探す）。
   * 描画のたびに作り直した配列を渡さないこと（探索の条件が毎回替わり、探し直しが止まらない）。
   */
  anyBasePoints: readonly number[] | null;
}): FinalRunHintState | null {
  const { result, earn, bonus, anyBasePoints } = args;
  const failing = result !== null && earn && isFinalRunOnlyFailure(result);
  const pt = result?.finalRunPt ?? 0;
  const finalBase = result?.finalBase ?? 0;
  // result.maxScore は計算本体で正規化済み（既定 1,100,000・上限 3,000,000）
  const maxScoreN = maxScoreNOf(result?.maxScore ?? 0);

  // 依存は数と基礎点の配列（計算するボタンで固定したもの）だけ。結果のオブジェクトが作り直されても探し直さない。
  const request = useMemo(
    () => (failing ? finalRunHintRequest(pt, anyBasePoints ?? [finalBase]) : null),
    [failing, pt, anyBasePoints, finalBase]
  );

  const [found, setFound] = useState<{ request: FinalRunAnyRequest; plans: FinalRunPlan[] } | null>(null);
  useEffect(() => {
    if (!request) return;
    // setState は区切りの後で呼ぶ（effect の中で同期に呼ばない）。打ち切りは request が替わったとき。
    return searchFinalRunAnyInChunks(request, {
      onProgress: () => {},
      onDone: (options) => setFound({ request, plans: options.flatMap((o) => o.plans) }),
    });
  }, [request]);

  return useMemo((): FinalRunHintState | null => {
    if (!request) return null;
    if (!found || found.request !== request) return { status: "searching" };
    return { status: "done", hint: finalRunHintFrom(found.plans, { bonus, maxScoreN }) };
  }, [request, found, bonus, maxScoreN]);
}
