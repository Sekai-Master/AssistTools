/**
 * @vitest-environment jsdom
 *
 * useFinalRunHint（希望Pt が組めないときの案内を、組めないときだけ 1 回探す）の安全網。
 *
 * ★ 縛ること
 *   - ラストプレイのせいで着地できず、「希望Ptを稼ぐ」のときだけ探す（ほかは null）
 *   - 探している間は searching、終わると done（まとめて回した planFinalRunHint と同じ答え）
 *   - 曲を選んだときはその曲の基礎点、曲は問わないときは渡した全基礎点で探す
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useFinalRunHint } from "./useFinalRunHint";
import { ENVY_ID, type MusicData } from "./lib/calculator";
import { maxScoreNOf } from "./lib/constants";
import { planFinalRunHint } from "./lib/finalRunHint";
import { planWithLastPlay } from "./lib/lastPlay";

afterEach(cleanup);

const MUSICS: MusicData[] = [
  { id: ENVY_ID, basePoint: 100 },
  { id: "melt", basePoint: 130 },
];

/** 1022 Pt をボーナス 250%・上限 110 万で計算した結果（Step② は組めて、ラストプレイだけ組めない）。 */
function resultFor(songId: string, finalText = "1022") {
  return planWithLastPlay(
    {
      currentPt: 1_000_000,
      targetPt: 1_031_022,
      talent: 0,
      bonus: 250,
      hasWorldPass: false,
      lastPlaySongId: songId,
      musicsList: MUSICS,
      options: { useMySekai: false, integrated: { step2ABase: 100 } },
    },
    "earn",
    finalText
  ).result;
}

type Args = Parameters<typeof useFinalRunHint>[0];
const setup = (args: Args) => renderHook((a: Args) => useFinalRunHint(a), { initialProps: args });

describe("useFinalRunHint", () => {
  it("曲を選んだとき: その曲の基礎点で探し、searching → done", async () => {
    const result = resultFor(ENVY_ID);
    expect(result.isVerified).toBe(false);
    expect(result.liveAdjustment.status).toBe("OK");
    const h = setup({ result, earn: true, bonus: 250, anyBasePoints: null });
    expect(h.result.current).toEqual({ status: "searching" });
    await waitFor(() => expect(h.result.current?.status).toBe("done"));
    expect(h.result.current).toEqual({
      status: "done",
      hint: planFinalRunHint(1022, [100], { bonus: 250, maxScoreN: maxScoreNOf(1_100_000) }),
    });
    expect(h.result.current).toEqual({ status: "done", hint: { kind: "either", bonus: 559.5, maxScore: null } });
  });

  it("曲は問わないとき: 渡した全基礎点で探す", async () => {
    const h = setup({ result: resultFor(ENVY_ID), earn: true, bonus: 250, anyBasePoints: [100, 130] });
    await waitFor(() => expect(h.result.current?.status).toBe("done"));
    expect(h.result.current).toEqual({ status: "done", hint: { kind: "either", bonus: 407.5, maxScore: 2_500_000 } });
  });

  it("「希望Ptを稼ぐ」でないとき・着地しているとき・結果がまだ無いときは探さない（null）", () => {
    expect(setup({ result: resultFor(ENVY_ID), earn: false, bonus: 250, anyBasePoints: null }).result.current).toBeNull();
    // 1000 Pt はエビ・ボーナス 250% で組める
    const landed = resultFor(ENVY_ID, "1000");
    expect(landed.isVerified).toBe(true);
    expect(setup({ result: landed, earn: true, bonus: 250, anyBasePoints: null }).result.current).toBeNull();
    expect(setup({ result: null, earn: true, bonus: 250, anyBasePoints: null }).result.current).toBeNull();
  });

  it("条件が替わったら前の答えを使わず searching に戻り、新しい条件の答えを出す", async () => {
    const h = setup({ result: resultFor(ENVY_ID), earn: true, bonus: 250, anyBasePoints: null });
    await waitFor(() => expect(h.result.current?.status).toBe("done"));
    h.rerender({ result: resultFor("melt"), earn: true, bonus: 250, anyBasePoints: null });
    expect(h.result.current).toEqual({ status: "searching" });
    await waitFor(() => expect(h.result.current?.status).toBe("done"));
    expect(h.result.current).toEqual({ status: "done", hint: { kind: "either", bonus: 407.5, maxScore: 2_500_000 } });
  });

  it("同じ条件で結果のオブジェクトだけが作り直されても、探し直さない（done のまま）", async () => {
    const h = setup({ result: resultFor(ENVY_ID), earn: true, bonus: 250, anyBasePoints: null });
    await waitFor(() => expect(h.result.current?.status).toBe("done"));
    h.rerender({ result: resultFor(ENVY_ID), earn: true, bonus: 250, anyBasePoints: null });
    expect(h.result.current?.status).toBe("done");
  });
});
