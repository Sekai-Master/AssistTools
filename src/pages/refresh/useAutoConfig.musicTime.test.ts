/**
 * @vitest-environment jsdom
 *
 * 休憩中オートの曲の候補から、曲長（musicTime）が無い曲を外す（外部の監査 D-H8、2026-12-07）。
 *
 * ★ 候補の 1 周の秒数は「曲長＋ロス」。曲長が無い曲を 0 秒として残すと、1 周がロスの秒数だけになり、
 *   休憩に入るオートの回数が化ける。1 回あたりの Pt が高ければ既定（1 位）にもなりうる。
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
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
