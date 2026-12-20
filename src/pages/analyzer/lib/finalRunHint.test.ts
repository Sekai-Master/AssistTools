import { describe, expect, it } from "vitest";
import {
  type FinalRunHint,
  HINT_SEARCH_BONUS,
  HINT_SEARCH_MAX_SCORE_N,
  finalRunHintFrom,
  finalRunHintSentence,
  planFinalRunHint,
} from "./finalRunHint";
import { finalRunSearchedMaxBonus, planFinalRun } from "./finalRun";
import { DEFAULT_MAX_SCORE_N, MAX_SCORE_CLIP, SCORE_STEP, maxScoreNOf } from "./constants";
import { ENVY_ID, type MusicData } from "./calculator";
import { planWithLastPlay } from "./lastPlay";

/**
 * ラストプレイ「希望Ptを稼ぐ」で組めないときの案内（2026-12-20）の安全網。
 *
 * 縛ること:
 *   1. 案内の数字は、日付ごとの全数検証（brain log/2026-12-20-birthday-pt-min-bonus.csv）と一致する
 *   2. 案内の数字は「その値なら組めて、1 刻み手前では組めない」（planFinalRun を直接呼んで確かめる）
 *   3. 広く探して絞った組は、上限を下げて直接呼んだ planFinalRun と同じ（1 回の探索で済ませる前提）
 *   4. 今の条件で組めるなら案内しない。どの条件でも組めないなら、その事実だけを言う
 *   5. 案内どおりにボーナスかスコア上限を変えると、計算全体（Step② を含む）が着地する
 */

/** 全数検証のときの楽曲データ（2026-12-11）の基礎点 28 種類: 100・103〜128・130。 */
const ALL_BASES = [100, ...Array.from({ length: 26 }, (_, i) => 103 + i), 130];

const at = (bonus: number, maxScore: number) => ({ bonus, maxScoreN: maxScoreNOf(maxScore) });

describe("全数検証（CSV）との一致: 曲は問わない・ボーナス 0 の人が組むのに要る最小のボーナス", () => {
  // [希望Pt, スコア上限 110 万のときの最小ボーナス, 300 万のときの最小ボーナス]（CSV の 3 列目と 5 列目）
  const ROWS: [number, number, number][] = [
    [701, 248, 117.5], // 7/1
    [801, 298, 146.5], // 8/1
    [1022, 407.5, 214.5], // 10/22
    [1201, 496.5, 275.5], // 12/1
    [1231, 511, 279], // 12/31
  ];
  it.each(ROWS)("%i Pt: 上限 110 万なら %s%、300 万なら %s%", (pt, at110, at300) => {
    expect(planFinalRunHint(pt, ALL_BASES, at(0, 1_100_000))).toEqual({ kind: "either", bonus: at110, maxScore: null });
    expect(planFinalRunHint(pt, ALL_BASES, at(0, 3_000_000))).toEqual({ kind: "either", bonus: at300, maxScore: null });
  });

  it("CSV で 0% の日付（6/30 は両方 0、12/25 は 300 万で 0）は、その条件では案内しない", () => {
    expect(planFinalRunHint(630, ALL_BASES, at(0, 1_100_000))).toBeNull();
    expect(planFinalRunHint(1225, ALL_BASES, at(0, 3_000_000))).toBeNull();
    // 12/25 は 110 万だと 22%（CSV）。ボーナス 0 のままでも上限を上げれば組める
    expect(planFinalRunHint(1225, ALL_BASES, at(0, 1_100_000))).toEqual({
      kind: "either",
      bonus: 22,
      maxScore: 1_780_000,
    });
  });
});

describe("案内の種類と文", () => {
  it("1022・曲は問わない・ボーナス 250%・上限 110 万: ボーナス 407.5% か、上限 250 万", () => {
    const hint = planFinalRunHint(1022, ALL_BASES, at(250, 1_100_000));
    expect(hint).toEqual({ kind: "either", bonus: 407.5, maxScore: 2_500_000 });
    expect(finalRunHintSentence(hint!, 1022, true)).toBe(
      "ラストプレイの 1,022 Pt は、ボーナス 407.5% 以上にするか、スコア上限を 250 万に上げると組めます。"
    );
  });

  it("1022・エビ（基礎点100）を指定・ボーナス 250%: その曲の基礎点で探す（上限を上げても足りないのでボーナスだけ）", () => {
    const hint = planFinalRunHint(1022, [100], at(250, 1_100_000));
    expect(hint).toEqual({ kind: "either", bonus: 559.5, maxScore: null });
    expect(finalRunHintSentence(hint!, 1022, false)).toBe("ラストプレイの 1,022 Pt は、ボーナス 559.5% 以上にすると組めます。");
  });

  it("上限を上げれば今のボーナスのまま組める（ボーナスを上げても上限 110 万では届かない）: 上限だけを言う", () => {
    const hint = planFinalRunHint(1822, [100], at(700, 1_100_000));
    expect(hint).toEqual({ kind: "either", bonus: null, maxScore: 2_560_000 });
    expect(finalRunHintSentence(hint!, 1822, false)).toBe("ラストプレイの 1,822 Pt は、スコア上限を 256 万に上げると組めます。");
  });

  it("一方だけでは組めず、両方を上げれば組める: ボーナスを一番低くできる組と、そのとき要る上限", () => {
    const hint = planFinalRunHint(1822, [100], at(250, 1_100_000));
    expect(hint).toEqual({ kind: "both", bonus: 629, maxScore: 3_000_000 });
    expect(finalRunHintSentence(hint!, 1822, false)).toBe(
      "ラストプレイの 1,822 Pt は、ボーナス 629% 以上にして、スコア上限を 300 万に上げると組めます。"
    );
  });

  it("ボーナス 1000%・上限 300 万でも組めない: その事実だけ（曲は問わない／曲を指定で言い方を変える）", () => {
    const any = planFinalRunHint(53, ALL_BASES, at(250, 1_100_000));
    expect(any).toEqual({ kind: "none" });
    expect(finalRunHintSentence(any!, 53, true)).toBe(
      "ラストプレイの 53 Pt は、どの基礎点の曲でも、ボーナスやスコア上限を変えても組めません。"
    );
    // 基礎点130 の曲は 1 回で最低 130 Pt なので 101 Pt は取れない（基礎点100 の曲なら取れる）
    const song = planFinalRunHint(101, [130], at(250, 1_100_000));
    expect(song).toEqual({ kind: "none" });
    expect(finalRunHintSentence(song!, 101, false)).toBe(
      "ラストプレイの 101 Pt は、この曲では、ボーナスやスコア上限を変えても組めません。"
    );
  });

  it("今の条件で組めるなら案内しない（ボーナスが 0.5% 刻みでなくても planFinalRun と同じく切り下げて判定）", () => {
    expect(planFinalRunHint(1022, ALL_BASES, at(407.5, 1_100_000))).toBeNull();
    expect(planFinalRunHint(1022, ALL_BASES, at(250, 2_500_000))).toBeNull();
    // 407.9% は探索では 407.5% まで（finalRunSearchedMaxBonus）なので組める
    expect(planFinalRunHint(1022, ALL_BASES, at(407.9, 1_100_000))).toBeNull();
    // 407.4% は 407.0% までしか探さないので組めない
    expect(planFinalRunHint(1022, ALL_BASES, at(407.4, 1_100_000))?.kind).toBe("either");
  });
});

/** 案内の値で組めて、1 刻み手前では組めないことを planFinalRun を直接呼んで確かめる。 */
function assertTight(pt: number, bases: readonly number[], bonus: number, maxScore: number, hint: FinalRunHint) {
  const curN = maxScoreNOf(maxScore);
  const anyPlan = (b: number, n: number) => bases.some((base) => planFinalRun(pt, base, b, n).length > 0);
  // 今の条件では組めない（だから案内が出ている）
  expect(anyPlan(bonus, curN)).toBe(false);
  if (hint.kind === "either") {
    if (hint.bonus !== null) {
      expect(anyPlan(hint.bonus, curN)).toBe(true);
      expect(anyPlan(hint.bonus - 0.5, curN)).toBe(false);
    } else {
      expect(anyPlan(HINT_SEARCH_BONUS, curN)).toBe(false);
    }
    if (hint.maxScore !== null) {
      expect(anyPlan(bonus, maxScoreNOf(hint.maxScore))).toBe(true);
      expect(anyPlan(bonus, maxScoreNOf(hint.maxScore - SCORE_STEP))).toBe(false);
    } else {
      expect(anyPlan(bonus, HINT_SEARCH_MAX_SCORE_N)).toBe(false);
    }
  } else if (hint.kind === "both") {
    expect(anyPlan(HINT_SEARCH_BONUS, curN)).toBe(false);
    expect(anyPlan(bonus, HINT_SEARCH_MAX_SCORE_N)).toBe(false);
    expect(anyPlan(hint.bonus, maxScoreNOf(hint.maxScore))).toBe(true);
    expect(anyPlan(hint.bonus - 0.5, HINT_SEARCH_MAX_SCORE_N)).toBe(false);
    expect(anyPlan(hint.bonus, maxScoreNOf(hint.maxScore - SCORE_STEP))).toBe(false);
  } else {
    expect(anyPlan(HINT_SEARCH_BONUS, HINT_SEARCH_MAX_SCORE_N)).toBe(false);
  }
}

describe("案内の値は「その値で組めて、1 刻み手前では組めない」（planFinalRun を直接呼んで照合）", () => {
  const CASES: [string, number, readonly number[], number, number][] = [
    ["1022・曲は問わない・250%・110万", 1022, ALL_BASES, 250, 1_100_000],
    ["1022・曲は問わない・300%・110万", 1022, ALL_BASES, 300, 1_100_000],
    ["1022・基礎点100・250%・110万", 1022, [100], 250, 1_100_000],
    ["1231・曲は問わない・0%・300万", 1231, ALL_BASES, 0, MAX_SCORE_CLIP],
    ["1225・曲は問わない・0%・110万", 1225, ALL_BASES, 0, 1_100_000],
    ["1822・基礎点100・700%・110万（上限だけ）", 1822, [100], 700, 1_100_000],
    ["1822・基礎点100・250%・110万（両方）", 1822, [100], 250, 1_100_000],
    ["101・基礎点130（組めない）", 101, [130], 250, 1_100_000],
  ];
  it.each(CASES)("%s", (_name, pt, bases, bonus, maxScore) => {
    const hint = planFinalRunHint(pt, bases, at(bonus, maxScore));
    expect(hint).not.toBeNull();
    assertTight(pt, bases, bonus, maxScore, hint!);
  });
});

describe("1 回の探索で済ませる前提: 広く探して絞った組 = 上限を下げて直接呼んだ組（順序込み）", () => {
  // [希望Pt, 基礎点, ボーナス, スコア係数の上限, 絞った組の数が 0 か]（空どうしの一致だけで通らないよう、空でない例を含める）
  const CASES: [number, number, number, number, boolean][] = [
    [1022, 130, 250, DEFAULT_MAX_SCORE_N, true],
    [1225, 130, 22.3, DEFAULT_MAX_SCORE_N, false],
    [1225, 100, 0, HINT_SEARCH_MAX_SCORE_N, false],
    [3150, 114, 407.5, 120, false],
  ];
  it.each(CASES)("pt %i・基礎点 %i・ボーナス %s%・係数 %i", (pt, base, bonus, n, empty) => {
    const wide = planFinalRun(pt, base, HINT_SEARCH_BONUS, HINT_SEARCH_MAX_SCORE_N);
    const narrowed = wide.filter((p) => p.bonus <= finalRunSearchedMaxBonus(bonus) && p.minScore / SCORE_STEP <= n);
    expect(narrowed).toEqual(planFinalRun(pt, base, bonus, n));
    expect(narrowed.length === 0).toBe(empty);
  });

  it("finalRunHintFrom は今の条件で組める組が 1 つでもあれば null", () => {
    const plans = planFinalRun(1225, 130, HINT_SEARCH_BONUS, HINT_SEARCH_MAX_SCORE_N);
    expect(finalRunHintFrom(plans, at(22, 1_100_000))).toBeNull();
    expect(finalRunHintFrom(plans, at(21.5, 1_100_000))).not.toBeNull();
    expect(finalRunHintFrom([], at(250, 1_100_000))).toEqual({ kind: "none" });
  });
});

describe("案内どおりに変えると、計算全体（Step② を含む）が着地する", () => {
  const MUSICS: MusicData[] = [
    { id: ENVY_ID, basePoint: 100 },
    { id: "melt", basePoint: 130 },
  ];
  const run = (bonus: number, maxScore: number) =>
    planWithLastPlay(
      {
        currentPt: 1_000_000,
        targetPt: 1_031_022,
        talent: 0,
        bonus,
        hasWorldPass: false,
        lastPlaySongId: "melt",
        musicsList: MUSICS,
        options: { useMySekai: false, maxScore, integrated: { step2ABase: 100 } },
      },
      "earn",
      "1022"
    ).result;

  it("1022・基礎点130 の曲・ボーナス 250%・上限 110 万は着地しない → 407.5% でも、上限 250 万でも着地する", () => {
    expect(run(250, 1_100_000).isVerified).toBe(false);
    const hint = planFinalRunHint(1022, [130], at(250, 1_100_000));
    expect(hint).toEqual({ kind: "either", bonus: 407.5, maxScore: 2_500_000 });
    expect(run(407.5, 1_100_000).isVerified).toBe(true);
    expect(run(250, 2_500_000).isVerified).toBe(true);
    // 1 刻み手前では着地しない
    expect(run(407, 1_100_000).isVerified).toBe(false);
    expect(run(250, 2_480_000).isVerified).toBe(false);
  });
});
