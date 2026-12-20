/**
 * Step② の 1 枚と「ほかのやり方」の写し方（planView.ts）。
 *
 * ★ 縛ること
 *   - 「叩かずクリア」はスコア 0〜19,999 の帯（minScore 0）のときだけ。ほかは「範囲に入ったら手を止める」
 *   - 回が 2 回以上なら「1回目」「1〜3回目」と順に番号を振る。1 回なら振らない
 *   - 今のボーナスと同じ値（multiA が生の値で持つ）は「今の編成のまま」として扱う
 *   - 曲が全部同じなら曲は 1 つにまとめ、違えば回ごとに出す。秒数が 1 つでも不明なら所要は出さない
 *   - 候補の行は、スコアのほかは今の 1 枚と違う所だけを書く
 */
import { describe, expect, it } from "vitest";
import type { MultiLiveUnit } from "../../lib/multiLiveAdjust";
import { buildAltView, buildPlanView, methodOf, METHOD_LABEL } from "./planView";
import type { SuggestMusic } from "./types";

const ENVY: SuggestMusic = { id: "074", title: "独りんぼエンヴィー", basePoint: 100, jacketLink: "e", musicTime: 74.8 };
const D: SuggestMusic = { id: "301", title: "曲D", basePoint: 103, jacketLink: "d", musicTime: 95 };
const songs = new Map([[100, ENVY], [103, D]]);
const songFor = (b: number) => songs.get(b);

function unit(p: Partial<MultiLiveUnit>): MultiLiveUnit {
  return { basePoint: 100, liveBonus: 0, minScore: 700_000, maxScore: 719_999, pt: 100, count: 1, ...p };
}
function plan(units: MultiLiveUnit[]) {
  return {
    units,
    liveCount: units.reduce((s, u) => s + u.count, 0),
    lbCost: units.reduce((s, u) => s + u.liveBonus * u.count, 0),
  };
}

describe("叩き方", () => {
  it("叩かずクリアは 0〜19,999 の帯だけ", () => {
    expect(methodOf({ minScore: 0 })).toBe("idle");
    expect(methodOf({ minScore: 20_000 })).toBe("stop");
    expect(METHOD_LABEL.idle).toBe("叩かずクリア");
    expect(METHOD_LABEL.stop).toBe("範囲に入ったら手を止める");
  });
});

describe("1 枚", () => {
  it("1 回なら番号を振らず、曲は上に 1 つ", () => {
    const v = buildPlanView(plan([unit({})]), songFor, 250);
    expect(v.plays[0].ord).toBeUndefined();
    expect(v.song).toEqual({ title: "独りんぼエンヴィー", sec: 75 });
    expect(v.plays[0].song).toBeUndefined();
    expect(v.liveCount).toBe(1);
    expect(v.durationSec).toBeGreaterThan(0);
  });

  it("複数回は回の数どおりに番号を振る（3 回 + 1 回 → 1〜3回目・4回目）", () => {
    const v = buildPlanView(
      plan([unit({ count: 3, minScore: 0, maxScore: 19_999 }), unit({ bonus: 2.5 })]),
      songFor,
      250
    );
    expect(v.plays.map((p) => p.ord)).toEqual(["1〜3回目", "4回目"]);
    expect(v.plays.map((p) => p.bonus)).toEqual([undefined, 2.5]);
    expect(v.plays.map((p) => p.method)).toEqual(["idle", "stop"]);
  });

  it("今のボーナスと同じ値は「今の編成のまま」", () => {
    const v = buildPlanView(plan([unit({ bonus: 250 })]), songFor, 250);
    expect(v.plays[0].bonus).toBeUndefined();
  });

  it("曲が違えば回ごとに出す。秒数が不明な曲があれば所要は出さない", () => {
    const v = buildPlanView(plan([unit({}), unit({ basePoint: 103 })]), songFor, 250);
    expect(v.song).toBeUndefined();
    expect(v.plays.map((p) => p.song?.title)).toEqual(["独りんぼエンヴィー", "曲D"]);
    const unknown = buildPlanView(plan([unit({ basePoint: 999 })]), songFor, 250);
    expect(unknown.song).toEqual({ title: "基礎点 999 の曲" });
    expect(unknown.durationSec).toBeUndefined();
  });
});

describe("ほかのやり方の行", () => {
  const cur = buildPlanView(plan([unit({})]), songFor, 250);

  it("編成で合わせる: 組み替える先を見出しにし、同じ所は書かない", () => {
    const alt = buildPlanView(plan([unit({ bonus: 247.5, minScore: 720_000, maxScore: 739_999 })]), songFor, 250);
    expect(buildAltView(alt, cur, "bonus")).toEqual({
      title: ["ボーナス 247.5% に組み替え"],
      meta: ["スコア 720,000〜739,999"],
    });
  });

  it("編成で合わせる: 2 回目だけ組み替えるなら「2回目を」。回数・叩き方が違えば書く", () => {
    const alt = buildPlanView(
      plan([unit({ minScore: 0, maxScore: 19_999 }), unit({ bonus: 2, minScore: 0, maxScore: 19_999 })]),
      songFor,
      250
    );
    expect(buildAltView(alt, cur, "bonus")).toEqual({
      title: ["2回目を", "ボーナス 2% に組み替え"],
      meta: ["スコア 0〜19,999", "叩かずクリア", "2回", "約5分"], // (74.8 + 47) × 2 秒 を切り上げ
    });
  });

  it("曲で合わせる: 曲名を見出しにし、違う曲なら「に替える」", () => {
    const alt = buildPlanView(plan([unit({ basePoint: 103, liveBonus: 1 })]), songFor, 250);
    expect(buildAltView(alt, cur, "song")).toEqual({
      title: ["曲D", "に替える"],
      meta: ["スコア 700,000〜719,999", "1炊き", "使うLB 1個"],
    });
    const two = buildPlanView(plan([unit({}), unit({ basePoint: 103 })]), songFor, 250);
    expect(buildAltView(two, cur, "song").title).toEqual(["独りんぼエンヴィー・", "曲D", "に替える"]);
    const same = buildPlanView(plan([unit({ minScore: 20_000, maxScore: 39_999 })]), songFor, 250);
    expect(buildAltView(same, cur, "song").title).toEqual(["独りんぼエンヴィー"]);
  });

  it("どちらでもよい: 曲が替わるか・組み替えるかの両方を、今の 1 枚と比べて書く", () => {
    const rebuildEnvy = buildPlanView(plan([unit({ bonus: 120 })]), songFor, 250);
    const keepD = buildPlanView(plan([unit({ basePoint: 103 })]), songFor, 250);
    // 今の 1 枚が曲 D（組み替え無し）→ エンヴィーで組み替える行
    expect(buildAltView(rebuildEnvy, keepD, "both").title).toEqual(["独りんぼエンヴィーで", "ボーナス 120% に組み替え"]);
    // 今の 1 枚がエンヴィーで組み替え → 曲 D で組み替えない行
    expect(buildAltView(keepD, rebuildEnvy, "both").title).toEqual(["今の編成のまま、", "曲D", "に替える"]);
    // どちらも組み替えず、曲だけ替わる
    expect(buildAltView(keepD, cur, "both").title).toEqual(["曲D", "に替える"]);
    // 曲が同じなら組み替えの見出し
    expect(buildAltView(rebuildEnvy, cur, "both").title).toEqual(["ボーナス 120% に組み替え"]);
    expect(buildAltView(cur, rebuildEnvy, "both").title).toEqual(["今の編成のまま"]);
  });
});
