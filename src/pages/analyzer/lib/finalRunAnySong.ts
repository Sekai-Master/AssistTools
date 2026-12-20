import { maxScoreNOf, normalizeMaxScore } from "./constants";
import type { CalculationResultV6, MusicData } from "./calculator";
import { type FinalRunPlan, planFinalRun } from "./finalRun";
import { parseAmount } from "./inputParsing";
import { distinctBasePoints } from "./multiLiveAdjust";
import { byDistanceTo, recommendPlans } from "./recommendPlans";
import type { SuggestMusic } from "../steps/liveAdjust/types";

/**
 * ラストプレイ「曲は問わない」（v1.37.0）。
 *
 * 利用者の要望「希望ポイントがあるだけで曲は何でもよいパターン」を、
 * 「希望Pt を入れたら、曲を選ばなくても基礎点ごとの候補（ボーナス・LB・スコア帯）を並べる」と読む。
 *
 * ## 曲に依存するのは ③ だけ
 *
 * calculatePlanV6 で曲（finalSongId）が効くのは finalBase → planFinalRun → finalRunPlans と、
 * 「締めの組が1つでもあるか」（finalRunReachable → isVerified）だけ。①マイセカイ・②ライブ調整の
 * 逆算は希望Pt（finalRunPt）だけで決まる（finalRunAnySong.test.ts の「前段」で縛っている）。
 * なので計算本体は1回だけ回し、③の探索を実在する基礎点の数だけ回して、採択した基礎点で
 * ③ と判定だけを差し替える（resultForBase）。前段を基礎点の数だけ回し直さない。
 *
 * ## 探索は既存のものを呼ぶだけ
 *
 * 1基礎点ぶんの探索は planFinalRun そのもの（push 順も同じ）。推奨は recommendPlans・byDistanceTo
 * そのもの。ここに新しい探索や推奨の規則は書かない（経路を2本にすると片方だけ古くなる）。
 *
 * ## 重さ
 *
 * 実在する基礎点は 28 種類（2026-12 の楽曲データ）。ボーナス 1000%・スコア上限 3,000,000 の最悪では
 * 28 回ぶんで 1 秒を超えるので、UI からは searchFinalRunAnyInChunks で1基礎点ずつ区切って回す。
 */

/** 「曲は問わない」の探索条件。計算するボタンを押した時点の入力で固定する。 */
export interface FinalRunAnyRequest {
  /** 希望Pt（= result.finalRunPt）。 */
  pt: number;
  /** 入力したイベントボーナス(%)。探索の上限と推奨の物差しに使う。 */
  bonus: number;
  /** スコア係数の上限（= maxScoreNOf(result.maxScore)）。 */
  maxScoreN: number;
  /** 楽曲データに実在する基礎点（小さい順）。 */
  basePoints: readonly number[];
}

/** 1基礎点ぶんの探索結果（取れなければ plans は空）。 */
export interface FinalRunBaseFound {
  basePoint: number;
  plans: FinalRunPlan[];
}

/** 取れる基礎点1つぶん。recommended は今の推奨と同じ選び方の結果（先頭が既定の採択）。 */
export interface FinalRunBaseOption extends FinalRunBaseFound {
  recommended: FinalRunPlan[];
}

/**
 * 計算するボタンの入力から探索条件を作る。読み方は計算本体と揃える:
 *   pt        … planWithLastPlay の earn と同じ parseAmount
 *   maxScoreN … calculatePlanV6 と同じ normalizeMaxScore → maxScoreNOf
 *   基礎点    … モードB・dynamicReserve と同じ distinctBasePoints（実測補正・配信停止の除外は読み込み時に済んでいる）
 * 一致は finalRunAnySong.test.ts で縛っている。
 */
export function buildFinalRunAnyRequest(args: {
  finalText: string;
  bonus: number;
  maxScore: number | undefined;
  musics: readonly MusicData[];
}): FinalRunAnyRequest {
  return {
    pt: parseAmount(args.finalText),
    bonus: args.bonus,
    maxScoreN: maxScoreNOf(normalizeMaxScore(args.maxScore)),
    basePoints: distinctBasePoints(args.musics),
  };
}

function searchBase(req: FinalRunAnyRequest, basePoint: number): FinalRunBaseFound {
  return { basePoint, plans: planFinalRun(req.pt, basePoint, req.bonus, req.maxScoreN) };
}

/**
 * 取れる基礎点だけを残し、使いやすい順に並べる。
 *
 * 並べ方は「各基礎点の推奨の先頭」を、1曲のときの推奨と同じ物差し（recommendPlans・byDistanceTo）で比べる:
 * 25%刻みのボーナス → 今のボーナスに近い → 必要スコアが低い。先頭の基礎点の先頭の組は、
 * 1曲のときの推奨を全基礎点に広げたときの一番手と同じになる。
 * 1曲のときの推奨と同じ規則にそろえたのは、経路を2本にすると片方だけ古くなるため。
 * 注意: 25%刻みの段が先なので、今のボーナスちょうど（例 260%）で取れる基礎点より、
 * 25%刻み（例 250%）に組み替えれば取れる基礎点が上に来ることがある。基礎点の小さい順や
 * 候補の多い順にしなかったのは、今のボーナスに近い組を上に置くほうが目的に合うため。
 * 物差しが同じ基礎点どうしは基礎点の小さい順のまま（並べ替えが安定なので入力順が残る）。
 */
export function orderFinalRunOptions(
  found: readonly FinalRunBaseFound[],
  bonus: number
): FinalRunBaseOption[] {
  const options = found
    .filter((f) => f.plans.length > 0)
    .map((f) => ({ ...f, recommended: recommendPlans(f.plans, byDistanceTo(bonus)) }));
  // recommendPlans は「その他」の段も最後に残すので、plans があれば recommended[0] は必ずある。
  const keyed = options.map((option) => ({
    bonus: option.recommended[0].bonus,
    minScore: option.recommended[0].minScore,
    option,
  }));
  return recommendPlans(keyed, byDistanceTo(bonus), keyed.length).map((k) => k.option);
}

/** まとめて回す版（テスト・計測用）。UI は searchFinalRunAnyInChunks で同じことを区切って回す。 */
export function planFinalRunAnySong(req: FinalRunAnyRequest): FinalRunBaseOption[] {
  return orderFinalRunOptions(
    req.basePoints.map((b) => searchBase(req, b)),
    req.bonus
  );
}

/**
 * 1回の区切りで回してよい時間の目安(ms)。1基礎点は必ず回すので、1回の最長は
 * これ＋1基礎点ぶん（実測の最悪はスコア上限 3,000,000・ボーナス 1000% で約 55ms）。
 */
export const FINAL_RUN_ANY_CHUNK_MS = 8;

export interface ChunkDeps {
  /** 次の区切りを予約し、取り消す関数を返す。既定は setTimeout(fn, 0)。 */
  schedule?: (fn: () => void) => () => void;
  now?: () => number;
  budgetMs?: number;
}

const defaultSchedule = (fn: () => void) => {
  const t = setTimeout(fn, 0);
  return () => clearTimeout(t);
};

/**
 * 基礎点ごとの探索を区切って回す（UI スレッドを止めないため）。
 *
 * 呼んだ時点では何も計算せず、最初の区切りも予約する（計算するボタンの処理と同じ区切りで
 * 重い探索を始めない）。区切りごとに onProgress(探し終えた基礎点の数)、最後に onDone(並べた結果)。
 * 戻り値の関数で打ち切ると、残りは計算せず onDone も呼ばない（入力が変わった再計算で前の探索を捨てる）。
 */
export function searchFinalRunAnyInChunks(
  req: FinalRunAnyRequest,
  handlers: { onProgress: (searched: number) => void; onDone: (options: FinalRunBaseOption[]) => void },
  deps: ChunkDeps = {}
): () => void {
  const schedule = deps.schedule ?? defaultSchedule;
  const now = deps.now ?? (() => performance.now());
  const budget = deps.budgetMs ?? FINAL_RUN_ANY_CHUNK_MS;
  const found: FinalRunBaseFound[] = [];
  let next = 0;
  let cancelled = false;
  let cancelScheduled: () => void = () => {};

  const step = () => {
    if (cancelled) return;
    const start = now();
    // 少なくとも1基礎点は進める（持ち時間0でも止まらない）。
    while (next < req.basePoints.length) {
      found.push(searchBase(req, req.basePoints[next]));
      next += 1;
      if (now() - start >= budget) break;
    }
    if (next < req.basePoints.length) {
      handlers.onProgress(next);
      if (!cancelled) cancelScheduled = schedule(step);
      return;
    }
    handlers.onDone(orderFinalRunOptions(found, req.bonus));
  };

  cancelScheduled = schedule(step);
  return () => {
    cancelled = true;
    cancelScheduled();
  };
}

/**
 * 採択した基礎点で ③ と判定だけを差し替えた結果を作る（option が null なら「どの基礎点でも取れない」）。
 *
 * isVerified は calculatePlanV6 の「7. 検証」と同じ式。曲で変わるのは finalRunReachable だけなので、
 * 結果に載っている合計（finalEstimatedPt）と Step② の判定はそのまま使える。
 * その基礎点の曲を選んで本物の計算をした結果と一致することを finalRunAnySong.test.ts で縛っている
 * （calculator 側の式を変えたら、そのテストが落ちてここの直し忘れを知らせる）。
 */
export function resultForBase(
  result: CalculationResultV6,
  option: FinalRunBaseOption | null
): CalculationResultV6 {
  const finalRunPlans = option ? option.plans : [];
  const finalRunReachable = result.finalRunPt <= 0 || finalRunPlans.length > 0;
  return {
    ...result,
    finalBase: option ? option.basePoint : result.finalBase,
    finalRunPlans,
    isVerified:
      result.finalEstimatedPt === result.targetPt &&
      result.liveAdjustment.status === "OK" &&
      finalRunReachable,
  };
}

/**
 * 同じ基礎点の曲の候補から、いま選んでいる曲以外を1つ、等しい確率で選ぶ（「ランダムに選曲」ボタン用）。
 * 候補が現在の曲しか無い（または空）なら undefined。random は 0 以上 1 未満の値を返す関数（テストで差し替える）。
 */
export function pickRandomOtherSong(
  candidates: ReadonlyArray<SuggestMusic>,
  currentId: string | undefined,
  random: () => number = Math.random
): SuggestMusic | undefined {
  const others = candidates.filter((m) => m && m.id !== currentId);
  if (others.length === 0) return undefined;
  const i = Math.min(others.length - 1, Math.floor(random() * others.length));
  return others[i];
}
