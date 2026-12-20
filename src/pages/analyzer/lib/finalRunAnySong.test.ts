import { describe, expect, it } from "vitest";
import {
  type FinalRunAnyRequest,
  type FinalRunBaseFound,
  buildFinalRunAnyRequest,
  orderFinalRunOptions,
  pickRandomOtherSong,
  planFinalRunAnySong,
  resultForBase,
  searchFinalRunAnyInChunks,
} from "./finalRunAnySong";
import { ENVY_ID, type CalculationOptionsV6, type CalculationResultV6, type MusicData, calculatePlanV6 } from "./calculator";
import { type FinalRunPlan, planFinalRun } from "./finalRun";
import { DEFAULT_MAX_SCORE_N, maxScoreNOf } from "./constants";
import { distinctBasePoints } from "./multiLiveAdjust";
import { byDistanceTo, recommendPlans } from "./recommendPlans";
import { planWithLastPlay } from "./lastPlay";

/**
 * ラストプレイ「曲は問わない」（v1.37.0）の安全網。
 *
 * 縛ること:
 *   1. 前段（①マイセカイ・②ライブ調整）は希望Pt だけで決まり、曲で変わるのは
 *      finalRunPlans・finalBase・isVerified・logs だけ（この性質の上に設計している）。
 *   2. 基礎点ごとの候補は既存の planFinalRun と同じ探索（順序込みで一致）。取れない基礎点は出ない。
 *   3. 採択した基礎点の結果（resultForBase）は、その基礎点の曲を選んで計算した本物の結果と一致する。
 *   4. 基礎点どうしの並びは、既存の推奨（recommendPlans・byDistanceTo）の物差しに揃える。
 *   5. 区切って回す探索（UI 用）は、まとめて回した結果と同じで、打ち切れる。
 */

const MUSICS: MusicData[] = [
  { id: ENVY_ID, basePoint: 100 },
  { id: "melt", basePoint: 130 },
  { id: "m114", basePoint: 114 },
  { id: "m114b", basePoint: 114 },
];

const OPTION_SETS: { name: string; options: CalculationOptionsV6 }[] = [
  { name: "レガシー OFF", options: { useMySekai: false } },
  { name: "レガシー ON", options: {} },
  { name: "integrated ON", options: { useMySekai: true, integrated: { step2ABase: 100 } } },
  { name: "integrated OFF", options: { useMySekai: false, integrated: { step2ABase: 100 } } },
];

/** 曲に依存しない部分だけを残す（logs は曲 ID を書くので除く）。 */
function withoutSong(r: CalculationResultV6) {
  const { finalRunPlans: _p, finalBase: _b, isVerified: _v, logs: _l, ...rest } = r;
  return rest;
}

function withoutLogs(r: CalculationResultV6) {
  const { logs: _l, ...rest } = r;
  return rest;
}

function songIdOfBase(base: number): string {
  const found = MUSICS.find((m) => m.basePoint === base);
  if (!found) throw new Error(`no song for base ${base}`);
  return found.id;
}

function request(over: Partial<FinalRunAnyRequest> = {}): FinalRunAnyRequest {
  return { pt: 5_400, bonus: 250, maxScoreN: DEFAULT_MAX_SCORE_N, basePoints: [100, 114, 130], ...over };
}

describe("前段は希望Pt だけで決まる（曲で変わるのは ③ と判定だけ）", () => {
  it.each(OPTION_SETS)("$name: 曲だけ替えた計算の差は finalRunPlans・finalBase・isVerified・logs に限られる", ({ options }) => {
    const args = [1_000_000, 1_085_400, 5_400, 380_470, 250, false] as const;
    const envy = calculatePlanV6(...args, ENVY_ID, MUSICS, options);
    const melt = calculatePlanV6(...args, "melt", MUSICS, options);
    expect(withoutSong(melt)).toEqual(withoutSong(envy));
    // 対照: ③ の探索は本当に曲（基礎点）で変わっている（差が出ない比較で緑になっていないこと）
    expect(melt.finalBase).not.toBe(envy.finalBase);
    expect(melt.finalRunPlans).not.toEqual(envy.finalRunPlans);
  }, 30_000);
});

describe("planFinalRunAnySong — 基礎点ごとの候補は planFinalRun と同じ探索", () => {
  it("各基礎点の plans は planFinalRun(pt, 基礎点, bonus, maxScoreN) と順序込みで一致する", () => {
    const req = request();
    const options = planFinalRunAnySong(req);
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) {
      expect(o.plans).toEqual(planFinalRun(req.pt, o.basePoint, req.bonus, req.maxScoreN));
    }
  });

  it("取れる基礎点だけが並び、取れない基礎点は出ない", () => {
    // ボーナス0・156 Pt: 基礎点100 は最大 155（スコア上限 1,100,000）で届かない。114 と 130 は届く。
    const req = request({ pt: 156, bonus: 0 });
    expect(planFinalRun(156, 100, 0, DEFAULT_MAX_SCORE_N)).toEqual([]);
    const bases = planFinalRunAnySong(req).map((o) => o.basePoint);
    expect(bases.sort((a, b) => a - b)).toEqual([114, 130]);
  });

  it("どの基礎点でも取れないとき（53 Pt）は空", () => {
    expect(planFinalRunAnySong(request({ pt: 53 }))).toEqual([]);
  });

  it("各基礎点の推奨は今の推奨（recommendPlans・byDistanceTo(bonus)）と同じ", () => {
    const req = request();
    for (const o of planFinalRunAnySong(req)) {
      expect(o.recommended).toEqual(recommendPlans(o.plans, byDistanceTo(req.bonus)));
    }
  });
});

describe("orderFinalRunOptions — 基礎点どうしの並び", () => {
  const plan = (bonus: number, minScore: number): FinalRunPlan => ({
    liveBonus: 1,
    bonus,
    minScore,
    maxScore: minScore + 19_999,
  });

  it("各基礎点の推奨の先頭を、同じ物差し（25%刻み優先 → 今のボーナスに近い → 必要スコアが低い）で並べる", () => {
    const found: FinalRunBaseFound[] = [
      { basePoint: 100, plans: [plan(200, 0)] }, // 25%刻み・距離50
      { basePoint: 114, plans: [plan(250, 40_000)] }, // 25%刻み・距離0・スコア高め
      { basePoint: 120, plans: [plan(250, 0)] }, // 25%刻み・距離0・スコア低い
      { basePoint: 125, plans: [plan(249.5, 0)] }, // その他・距離0.5
      { basePoint: 130, plans: [] }, // 取れない → 出さない
    ];
    expect(orderFinalRunOptions(found, 250).map((o) => o.basePoint)).toEqual([120, 114, 100, 125]);
  });

  it("推奨の先頭が同じ基礎点どうしは、基礎点の小さい順のまま", () => {
    const found: FinalRunBaseFound[] = [
      { basePoint: 103, plans: [plan(250, 0)] },
      { basePoint: 104, plans: [plan(250, 0)] },
      { basePoint: 105, plans: [plan(250, 0)] },
    ];
    expect(orderFinalRunOptions(found, 250).map((o) => o.basePoint)).toEqual([103, 104, 105]);
  });
});

describe("resultForBase — 採択した基礎点の結果は、その曲を選んだ本物の計算と一致する", () => {
  it.each(OPTION_SETS)("$name: 取れる全基礎点で logs 以外が一致", ({ options }) => {
    const args = [1_000_000, 1_085_400, 5_400, 380_470, 250, false] as const;
    const pipeline = calculatePlanV6(...args, ENVY_ID, MUSICS, options);
    const req = request({ maxScoreN: maxScoreNOf(pipeline.maxScore) });
    const anyOptions = planFinalRunAnySong(req);
    expect(anyOptions.length).toBeGreaterThan(0);
    for (const o of anyOptions) {
      const real = calculatePlanV6(...args, songIdOfBase(o.basePoint), MUSICS, options);
      expect(withoutLogs(resultForBase(pipeline, o))).toEqual(withoutLogs(real));
    }
  }, 30_000);

  it("計算に使った曲（エビ）で取れなくても、別の基礎点で取れれば着地扱いになる", () => {
    // ボーナス0・156 Pt はエビ（基礎点100）では取れない（上の「取れない基礎点は出ない」と同じ条件）。
    const args = [1_000_000, 1_030_156, 156, 0, 0, false] as const;
    const options: CalculationOptionsV6 = { useMySekai: false, integrated: { step2ABase: 100 } };
    const pipeline = calculatePlanV6(...args, ENVY_ID, MUSICS, options);
    expect(pipeline.isVerified).toBe(false);
    const [first] = planFinalRunAnySong(request({ pt: 156, bonus: 0 }));
    const view = resultForBase(pipeline, first);
    expect(view.isVerified).toBe(true);
    expect(withoutLogs(view)).toEqual(
      withoutLogs(calculatePlanV6(...args, songIdOfBase(first.basePoint), MUSICS, options))
    );
  }, 30_000);

  it("候補が無いとき（null）はラストプレイの組が空で、着地しない", () => {
    const pipeline = calculatePlanV6(1_000_000, 1_030_053, 53, 0, 250, false, ENVY_ID, MUSICS, { useMySekai: false });
    const view = resultForBase(pipeline, null);
    expect(view.finalRunPlans).toEqual([]);
    expect(view.isVerified).toBe(false);
  });
});

describe("buildFinalRunAnyRequest — 計算本体と同じ入力の読み方", () => {
  it.each([undefined, 500_000, 2_500_000, 99_999_999])("スコア上限 %s: maxScoreN と pt が計算本体と一致する", (maxScore) => {
    for (const finalText of ["1,090", "5400"]) {
      const req = buildFinalRunAnyRequest({ finalText, bonus: 250, maxScore, musics: MUSICS });
      const { result } = planWithLastPlay(
        {
          currentPt: 1_000_000,
          targetPt: 1_100_000,
          talent: 380_470,
          bonus: 250,
          hasWorldPass: false,
          lastPlaySongId: ENVY_ID,
          musicsList: MUSICS,
          options: { useMySekai: false, maxScore },
        },
        "earn",
        finalText
      );
      expect(req.pt).toBe(result.finalRunPt);
      expect(req.maxScoreN).toBe(maxScoreNOf(result.maxScore));
      expect(req.bonus).toBe(250);
      expect(req.basePoints).toEqual(distinctBasePoints(MUSICS));
    }
  }, 30_000);
});

describe("searchFinalRunAnyInChunks — UI を止めないための区切った探索", () => {
  /** 予約された処理を手で1つずつ進める時計なしのスケジューラ。 */
  function manualScheduler() {
    const queue: (() => void)[] = [];
    return {
      schedule: (fn: () => void) => {
        queue.push(fn);
        return () => {
          const i = queue.indexOf(fn);
          if (i >= 0) queue.splice(i, 1);
        };
      },
      runAll: () => {
        let guard = 0;
        while (queue.length > 0 && guard++ < 1_000) queue.shift()!();
      },
      pending: () => queue.length,
    };
  }

  it("持ち時間0でも1回に1基礎点ずつ進み、まとめて回した結果と同じになる", () => {
    const req = request();
    const s = manualScheduler();
    const progress: number[] = [];
    let done: ReturnType<typeof planFinalRunAnySong> | null = null;
    searchFinalRunAnyInChunks(
      req,
      { onProgress: (n) => progress.push(n), onDone: (o) => (done = o) },
      { schedule: s.schedule, budgetMs: 0 }
    );
    // 呼んだ直後は何も計算しない（計算するボタンの処理を止めない）
    expect(done).toBeNull();
    s.runAll();
    expect(progress).toEqual([1, 2]);
    expect(done).toEqual(planFinalRunAnySong(req));
  });

  it("打ち切ると、残りを計算せず結果も返さない", () => {
    const s = manualScheduler();
    let done = false;
    const cancel = searchFinalRunAnyInChunks(
      request(),
      { onProgress: () => cancel(), onDone: () => (done = true) },
      { schedule: s.schedule, budgetMs: 0 }
    );
    s.runAll();
    expect(done).toBe(false);
    expect(s.pending()).toBe(0);
  });
});

describe("pickRandomOtherSong（ランダムに選曲）", () => {
  const song = (id: string) => ({ id, title: id, basePoint: 114, basePointSource: "remote" as const, musicTime: 100, jacketLink: "" });
  const three = [song("a"), song("b"), song("c")];

  it("いま選んでいる曲は選ばない", () => {
    for (const r of [0, 0.34, 0.5, 0.99]) {
      expect(pickRandomOtherSong(three, "b", () => r)?.id).not.toBe("b");
    }
  });

  it("残りの曲を等しい確率で選ぶ（乱数の両端でも範囲を外れない）", () => {
    expect(pickRandomOtherSong(three, "a", () => 0)?.id).toBe("b");
    expect(pickRandomOtherSong(three, "a", () => 0.999999)?.id).toBe("c");
    expect(pickRandomOtherSong(three, "a", () => 1)?.id).toBe("c");
  });

  it("選べる曲が無ければ undefined（候補が現在の曲だけ・空）", () => {
    expect(pickRandomOtherSong([song("a")], "a")).toBeUndefined();
    expect(pickRandomOtherSong([], "a")).toBeUndefined();
  });

  it("現在の曲が無い（候補なし→最初の選曲）ときは全部が対象", () => {
    expect(pickRandomOtherSong(three, undefined, () => 0)?.id).toBe("a");
  });
});
