import { useEffect, useMemo, useState } from "react";
import type { CalculationResultV6 } from "./lib/calculator";
import type { FinalRunPlan } from "./lib/finalRun";
import {
  type FinalRunAnyRequest,
  type FinalRunBaseOption,
  resultForBase,
  searchFinalRunAnyInChunks,
} from "./lib/finalRunAnySong";
import { candidatesForBase, resolveSong } from "./steps/liveAdjust/musicHelpers";
import type { SuggestMusic } from "./steps/liveAdjust/types";

/**
 * ラストプレイ「曲は問わない」の探索と採択（PointAnalyzer.tsx の 800 行対策で切り出し）。
 *
 * - 探索は request（計算するボタンで固定した条件）ごとに1回だけ、1基礎点ずつ区切って回す。
 *   Step② の曲・モードを替える再計算は request を引き継ぐので探し直さない。
 * - 採択（基礎点と組）は1つの値で持ち、どの request で選んだかも覚える。別の計算の採択や、
 *   別の基礎点の組（スコア帯）が画像に混ざらないようにするため。
 * - 基礎点ごとの曲は Step② の songByBase とは別に持つ（ラストプレイの選曲で Step② の曲が
 *   黙って替わらないように）。選び方（短い順の先頭・同じ基礎点の中で替える）は同じ部品を使う。
 */

export type FinalRunAnyState =
  | {
      status: "searching";
      request: FinalRunAnyRequest;
      /** 探し終えた基礎点の数。 */
      searched: number;
    }
  | {
      status: "done";
      request: FinalRunAnyRequest;
      /** 取れる基礎点（使いやすい順）。空なら「どの基礎点でも取れない」。 */
      options: FinalRunBaseOption[];
      /** 採択中の基礎点（既定は先頭）。 */
      option: FinalRunBaseOption | null;
      /** 利用者が選んだ組（未選択なら null。推奨カードを出す）。 */
      selectedPlan: FinalRunPlan | null;
      /** 画像に使う組（選んだ組 → 無ければ推奨の先頭）。 */
      plan: FinalRunPlan | null;
      /** 採択中の基礎点で叩く曲。 */
      song: SuggestMusic | undefined;
      /** 採択中の基礎点で ③ と判定を差し替えた結果。警告・画像はこれを見る。 */
      view: CalculationResultV6;
      songForBase: (basePoint: number) => SuggestMusic | undefined;
      selectBase: (basePoint: number) => void;
      selectPlan: (plan: FinalRunPlan | null) => void;
      pickSong: (basePoint: number, songId: string) => void;
    };

interface Pick {
  request: FinalRunAnyRequest;
  basePoint: number;
  plan: FinalRunPlan | null;
}

export function useFinalRunAnySong(
  request: FinalRunAnyRequest | null,
  result: CalculationResultV6 | null,
  musics: ReadonlyArray<SuggestMusic>
): FinalRunAnyState | null {
  const [found, setFound] = useState<{ request: FinalRunAnyRequest; options: FinalRunBaseOption[] } | null>(null);
  const [progress, setProgress] = useState<{ request: FinalRunAnyRequest; searched: number } | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [songByBase, setSongByBase] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!request) return;
    // setState は区切りの後で呼ぶ（effect の中で同期に呼ばない）。打ち切りは request が替わったとき。
    return searchFinalRunAnyInChunks(request, {
      onProgress: (searched) => setProgress({ request, searched }),
      onDone: (options) => setFound({ request, options }),
    });
  }, [request]);

  const options = found && found.request === request ? found.options : null;

  return useMemo((): FinalRunAnyState | null => {
    if (!request || !result) return null;
    if (!options) {
      return {
        status: "searching",
        request,
        searched: progress && progress.request === request ? progress.searched : 0,
      };
    }
    const current = pick && pick.request === request ? pick : null;
    const option = options.find((o) => o.basePoint === current?.basePoint) ?? options[0] ?? null;
    // 選んだ組は、その基礎点の候補に本当に入っているときだけ使う（別の基礎点の組を混ぜない）。
    const selectedPlan =
      current && option && current.plan && option.plans.includes(current.plan) ? current.plan : null;
    const songForBase = (basePoint: number) =>
      resolveSong(candidatesForBase(musics, basePoint), songByBase, basePoint);
    return {
      status: "done",
      request,
      options,
      option,
      selectedPlan,
      plan: selectedPlan ?? option?.recommended[0] ?? null,
      song: option ? songForBase(option.basePoint) : undefined,
      view: resultForBase(result, option),
      songForBase,
      // 採択中の基礎点をもう一度押しただけなら、選んだ組を消さない（画像の組が黙って推奨に戻らないように）。
      selectBase: (basePoint) =>
        setPick((prev) =>
          prev && prev.request === request && prev.basePoint === basePoint ? prev : { request, basePoint, plan: null }
        ),
      selectPlan: (plan) => option && setPick({ request, basePoint: option.basePoint, plan }),
      pickSong: (basePoint, songId) => setSongByBase((prev) => ({ ...prev, [basePoint]: songId })),
    };
  }, [request, result, options, progress, pick, musics, songByBase]);
}
