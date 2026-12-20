import { describe, expect, it } from "vitest";
import type { ModeAChoice } from "../../lib/modeAChoices";
import type { MultiLiveAdjustResult, MultiLivePlan, MultiLiveUnit } from "../../lib/multiLiveAdjust";
import { sortBothSides, sortPlansByDuration } from "./planOrdering";
import type { SuggestMusic } from "./types";

function unit(basePoint: number, count = 1): MultiLiveUnit {
  return { basePoint, liveBonus: 0, minScore: 0, maxScore: 19_999, pt: 1_000, count };
}

function plan(units: MultiLiveUnit[]): MultiLivePlan {
  const liveCount = units.reduce((s, u) => s + u.count, 0);
  return { units, liveCount, lbCost: 0, totalPt: liveCount * 1_000 };
}

describe("sortPlansByDuration", () => {
  it("演奏秒が判明しているプランを所要時間の昇順に並べる", () => {
    // 基礎点100=200秒(2回=400+overhead*2)・基礎点130=50秒(1回)。時間不明な基礎点は timeForBase が undefined。
    const timeForBase = (bp: number) => (bp === 100 ? 200 : bp === 130 ? 50 : undefined);
    const long = plan([unit(100, 2)]);
    const short = plan([unit(130, 1)]);
    const result = sortPlansByDuration([long, short], timeForBase);
    expect(result.map((r) => r.plan)).toEqual([short, long]);
  });

  it("所要時間が不明なプランは末尾に回す（順序は保持）", () => {
    const timeForBase = (bp: number) => (bp === 100 ? 100 : undefined);
    const known = plan([unit(100, 1)]);
    const unknownA = plan([unit(999, 1)]);
    const unknownB = plan([unit(998, 1)]);
    const result = sortPlansByDuration([unknownA, known, unknownB], timeForBase);
    expect(result.map((r) => r.plan)).toEqual([known, unknownA, unknownB]);
    expect(result[1].durationSec).toBeUndefined();
    expect(result[2].durationSec).toBeUndefined();
  });

  it("空配列は空配列を返す", () => {
    expect(sortPlansByDuration([], () => undefined)).toEqual([]);
  });
});

describe("sortBothSides（2 問目で「どちらでもよい」）", () => {
  // 秒数: 基礎点 100 = 75 秒（編成で合わせる曲）、103 = 95 秒、130 = 30 秒。1 回ごとに 47 秒を足す。
  const song = (id: string, basePoint: number, musicTime: number): SuggestMusic => ({
    id,
    title: id,
    basePoint,
    musicTime,
    jacketLink: "",
  });
  const envy = song("envy", 100, 75);
  const songs: Record<number, SuggestMusic> = { 100: envy, 103: song("d", 103, 95), 130: song("short", 130, 30) };
  const BONUS = 250;

  const u = (basePoint: number, extra: Partial<MultiLiveUnit> = {}): MultiLiveUnit => ({
    basePoint,
    liveBonus: 0,
    minScore: 0,
    maxScore: 19_999,
    pt: 1_000,
    count: 1,
    ...extra,
  });
  const p = (units: MultiLiveUnit[]): MultiLivePlan => {
    const liveCount = units.reduce((n, x) => n + x.count, 0);
    return { units, liveCount, lbCost: units.reduce((n, x) => n + x.liveBonus * x.count, 0), totalPt: 0 };
  };
  const multi = (plans: MultiLivePlan[], variants: MultiLivePlan[] = []): MultiLiveAdjustResult => ({
    status: "OK",
    plans,
    sameCountVariants: variants,
    liveCountCap: 50,
    maxPtPerLive: 0,
    minPtPerLive: 0,
    logs: [],
  });
  const choice = (id: string, plan: MultiLivePlan): ModeAChoice => ({
    id,
    kind: "rebuild",
    form: { type: "multi", plan },
    minTargetBonus: 0,
    liveCount: plan.liveCount,
    lbCost: plan.lbCost,
    totalPt: 0,
  });
  const run = (m: MultiLiveAdjustResult | undefined, choices: ModeAChoice[]) =>
    sortBothSides({
      multi: m,
      choices,
      basePoint: 100,
      currentBonus: BONUS,
      songForSongFixed: () => envy,
      songForBonusFixed: (b) => songs[b],
    });

  it("両方のやり方の候補を 1 列にし、所要の短い順に並べる（先頭が「次にやること」）", () => {
    const bLong = p([u(103), u(103)]); // (95+47)*2 = 284 秒
    const bShort = p([u(130)]); // 77 秒
    const aMid = p([u(100, { bonus: 120 })]); // 122 秒
    const out = run(multi([bLong], [bShort]), [choice("a1", aMid)]);
    expect(out.map((c) => [c.side, c.durationSec])).toEqual([
      ["bonusFixed", 77],
      ["songFixed", 122],
      ["bonusFixed", 284],
    ]);
  });

  it("編成で合わせる側が短ければ、それが先頭になる", () => {
    const out = run(multi([p([u(103), u(103)])]), [choice("a1", p([u(100, { bonus: 120 })]))]);
    expect(out[0].side).toBe("songFixed");
    expect(out[0].side === "songFixed" && out[0].choice.id).toBe("a1");
  });

  it("同じ秒なら曲で合わせる側が先。各やり方の中では渡した順を保つ", () => {
    const a1 = choice("a1", p([u(100, { bonus: 120 })]));
    const a2 = choice("a2", p([u(100, { bonus: 110 })]));
    const b1 = p([u(100, { liveBonus: 1 })]);
    const out = run(multi([b1]), [a1, a2]);
    expect(out.map((c) => c.key)).toEqual([`bonusFixed:${JSON.stringify({ kind: "primary" })}`, "songFixed:a1", "songFixed:a2"]);
  });

  it("秒数が分からない候補は末尾", () => {
    const unknown = p([u(999)]);
    const out = run(multi([unknown]), [choice("a1", p([u(100, { bonus: 120 }), u(100, { bonus: 120 })]))]);
    expect(out.map((c) => c.side)).toEqual(["songFixed", "bonusFixed"]);
    expect(out[1].durationSec).toBeUndefined();
  });

  it("中身が同じ候補（回の順だけ違うものも）は先の 1 件だけ残す。今のボーナスと同じ組み替え先は組み替え無しと見る", () => {
    const b1 = p([u(100, { liveBonus: 1 }), u(100)]);
    const sameAsB1 = p([u(100), u(100, { liveBonus: 1, bonus: BONUS })]);
    const other = p([u(100), u(100, { bonus: 120 })]);
    const out = run(multi([b1]), [choice("dup", sameAsB1), choice("other", other)]);
    expect(out.map((c) => c.key)).toEqual([`bonusFixed:${JSON.stringify({ kind: "primary" })}`, "songFixed:other"]);
  });

  it("合わせられない側（undefined・空）は入れない", () => {
    expect(run(undefined, [choice("a1", p([u(100)]))]).map((c) => c.side)).toEqual(["songFixed"]);
    expect(run({ ...multi([p([u(130)])]), status: "NG" }, []).length).toBe(0);
    expect(run(multi([p([u(130)])]), []).map((c) => c.side)).toEqual(["bonusFixed"]);
  });
});
