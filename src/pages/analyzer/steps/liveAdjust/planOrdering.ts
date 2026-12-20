import { planDurationSec, type TimeForBase } from "../../lib/planDuration";
import type { ModeAChoice } from "../../lib/modeAChoices";
import type { MultiLiveAdjustResult, MultiLivePlan } from "../../lib/multiLiveAdjust";
import { modeBCandidates } from "./planSelection";
import { planOfChoice, timeForSongs, type SongForBase } from "./planView";
import type { Adopted } from "./types";

/**
 * Step2 モードB（入力編成＋曲選択）の提示順。
 *
 * 「本数を変える」軸（multi.plans）と「本数を変えずに内訳を変える」軸
 * （multi.sameCountVariants）は lib 側では別配列で管理されているが、UIでは
 * 「実行に何分かかるか」という単一の軸で1列に提示する（docs §3-B）。
 * lib の配列自体は並べ替えない（frontier セマンティクス禁じ手）。ここは
 * 統合後の候補集合を写像し、時間昇順（不明は末尾）に並べ替えるだけの純関数。
 */
export interface OrderedPlan {
  plan: MultiLivePlan;
  durationSec: number | undefined;
}

/** 安定ソート（Array.prototype.sort は ES2019 以降 stable）。同時間の並びは入力順を保つ。 */
export function sortPlansByDuration(
  plans: readonly MultiLivePlan[],
  timeForBase: TimeForBase
): OrderedPlan[] {
  const withTime: OrderedPlan[] = plans.map((plan) => ({
    plan,
    durationSec: planDurationSec(plan, timeForBase),
  }));
  const known = withTime.filter((p) => p.durationSec !== undefined);
  const unknown = withTime.filter((p) => p.durationSec === undefined);
  known.sort((a, b) => (a.durationSec as number) - (b.durationSec as number));
  return [...known, ...unknown];
}

type PlanLike = Pick<MultiLivePlan, "units" | "liveCount" | "lbCost">;

/** 2 問目で「どちらでもよい」と答えたときの候補 1 件。どちらのやり方の案かと、選んだことを覚える key を持つ。 */
export type BothSideCandidate =
  | { side: "bonusFixed"; key: string; adopted: Adopted; plan: MultiLivePlan; durationSec: number | undefined }
  | { side: "songFixed"; key: string; choice: ModeAChoice; plan: PlanLike; durationSec: number | undefined };

/**
 * 中身の署名。回ごとの曲・組み替え先（今のボーナスと同じ値は組み替え無し）・炊き数・スコアの帯・回数。
 * 回の順だけが違う案は同じ案として扱う（並べ替えて比べる）。
 */
function contentOf(plan: PlanLike, songFor: SongForBase, currentBonus: number): string {
  return plan.units
    .map((u) =>
      JSON.stringify([
        songFor(u.basePoint)?.id ?? `base:${u.basePoint}`,
        u.bonus === undefined || u.bonus === currentBonus ? null : u.bonus,
        u.liveBonus,
        u.minScore,
        u.maxScore,
        u.count,
      ])
    )
    .sort()
    .join("|");
}

/**
 * 「どちらでもよい」の並び。曲で合わせる候補（modeBCandidates の順）に、編成で合わせる候補
 * （choices の順）を続けた 1 列を、sortPlansByDuration と同じ決まり（所要秒の昇順・不明は末尾・
 * 同じ秒は入力順）で並べる。同じ秒なら曲で合わせる側が先。中身が同じ候補は先の 1 件だけ残す。
 * 合わせられない側は、呼び出し側が空（multi は undefined、choices は []）で渡す。
 */
export function sortBothSides(input: {
  multi: MultiLiveAdjustResult | undefined;
  choices: readonly ModeAChoice[];
  /** 編成で合わせるときの曲の基礎点。 */
  basePoint: number;
  currentBonus: number;
  songForSongFixed: SongForBase;
  songForBonusFixed: SongForBase;
}): BothSideCandidate[] {
  const timeB = timeForSongs(input.songForBonusFixed);
  const timeA = timeForSongs(input.songForSongFixed);
  const b: BothSideCandidate[] =
    input.multi?.status === "OK"
      ? modeBCandidates(input.multi).map((r) => ({
          side: "bonusFixed" as const,
          key: `bonusFixed:${JSON.stringify(r.adopted)}`,
          adopted: r.adopted,
          plan: r.plan,
          durationSec: planDurationSec(r.plan, timeB),
        }))
      : [];
  const a: BothSideCandidate[] = input.choices.map((choice) => {
    const plan = planOfChoice(choice, input.basePoint);
    return { side: "songFixed" as const, key: `songFixed:${choice.id}`, choice, plan, durationSec: planDurationSec(plan, timeA) };
  });
  const all = [...b, ...a];
  const known = all.filter((c) => c.durationSec !== undefined);
  const unknown = all.filter((c) => c.durationSec === undefined);
  known.sort((x, y) => (x.durationSec as number) - (y.durationSec as number));
  const seen = new Set<string>();
  return [...known, ...unknown].filter((c) => {
    const songFor = c.side === "bonusFixed" ? input.songForBonusFixed : input.songForSongFixed;
    const sig = contentOf(c.plan, songFor, input.currentBonus);
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}
