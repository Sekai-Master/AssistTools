/**
 * @vitest-environment jsdom
 *
 * 休憩中オートの曲の候補から、曲長（musicTime）が無い曲を外す（外部の監査 D-H8、2026-12-07）。
 *
 * ★ 候補の 1 周の秒数は「曲長＋ロス」。曲長が無い曲を 0 秒として残すと、1 周がロスの秒数だけになり、
 *   休憩に入るオートの回数が化ける。1 回あたりの Pt が高ければ既定（1 位）にもなりうる。
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { RankingMusic } from "../ranking/useRankingMusics";

const song = (musicId: string, musicTime: number | null, baseScoreAuto: number): RankingMusic => ({
  musicId,
  title: `曲${musicId}`,
  difficulty: "master",
  playLevel: 30,
  noteCount: 1000,
  baseScore: 1.1,
  skillScoreSolo: [0.07, 0.07, 0.07, 0.07, 0.07, 0.07],
  baseScoreAuto,
  skillScoreAuto: [0.05, 0.05, 0.05, 0.05, 0.05, 0.05],
  skillScoreMulti: [0.07, 0.07, 0.07, 0.07, 0.07, 0.1],
  feverScore: 0.1,
  musicTime,
  eventRate: 100,
  jacketLink: "",
});

vi.mock("../ranking/useRankingMusics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ranking/useRankingMusics")>();
  return {
    ...actual,
    useRankingMusics: () => ({
      // 曲長なしの曲のほうが 1 回あたりの Pt が高い（そのままなら 1 位になる）
      entries: [song("001", null, 0.9), song("002", 120, 0.7)],
      loading: false,
      error: null,
    }),
  };
});

import { useAutoConfig } from "./useAutoConfig";

describe("休憩中オートの曲の候補", () => {
  it("曲長が無い曲は候補に出さず、既定は曲長の分かっている曲になる", () => {
    const { result } = renderHook(() => useAutoConfig({ enabled: true, power: 300_000, bonus: 300 }));
    expect(result.current.options.map((o) => o.key)).toEqual([expect.stringContaining("002")]);
    expect(result.current.runtime.cycleSec).toBeGreaterThan(120);
  });
});

/**
 * ★ 曲長の無い曲を選んでいたとき（保存したプランの呼び出しなど）、黙って 1 位の曲に戻さない
 *   （候補を消さない、のコメントと同じ考え。PR #312 のレビューの指摘）。選んだ曲は候補に残し、
 *   1 周の秒数は分からないので 0（休憩には入れない）にして、「1回の所要」を手で入れれば計算する。
 */
describe("曲長の無い曲を選んでいたとき", () => {
  it("選んだ曲は候補に残り、1 周の秒数は 0（ロスだけの 1 周で回数を化けさせない）", () => {
    const { result } = renderHook(() => useAutoConfig({ enabled: true, power: 300_000, bonus: 300 }));
    act(() => result.current.setSongKey("001:master"));
    expect(result.current.songKey).toBe("001:master");
    expect(result.current.options.map((o) => o.key)).toEqual(["002:master", "001:master"]);
    expect(result.current.runtime.cycleSec).toBe(0);
  });

  it("「1回の所要」を手で入れれば、その秒数で計算する", () => {
    const { result } = renderHook(() => useAutoConfig({ enabled: true, power: 300_000, bonus: 300 }));
    act(() => {
      result.current.setSongKey("001:master");
      result.current.setCycleOverride("200");
    });
    expect(result.current.songKey).toBe("001:master");
    expect(result.current.runtime.cycleSec).toBe(200);
  });
});
