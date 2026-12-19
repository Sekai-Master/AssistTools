/**
 * @vitest-environment jsdom
 *
 * useFinalRunAnySong（ラストプレイ「曲は問わない」の探索と採択）の安全網。
 *
 * ★ 縛ること
 *   - 探している間は searching、終わると done（結果はまとめて回した planFinalRunAnySong と同じ）
 *   - 選んだ組は、採択中の基礎点をもう一度押しても消えない（別の基礎点を押したときだけ推奨に戻る）
 *   - 新しい計算（request が替わる）では前の採択を使わない
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useFinalRunAnySong } from "./useFinalRunAnySong";
import { type FinalRunAnyRequest, planFinalRunAnySong } from "./lib/finalRunAnySong";
import { calculatePlanV6, ENVY_ID } from "./lib/calculator";
import { DEFAULT_MAX_SCORE_N } from "./lib/constants";
import type { SuggestMusic } from "./steps/liveAdjust/types";

afterEach(cleanup);

const MUSICS: SuggestMusic[] = [
  { id: ENVY_ID, title: "独りんぼエンヴィー", basePoint: 100, jacketLink: "e.webp", musicTime: 74.8 },
  { id: "048", title: "メルト", basePoint: 130, jacketLink: "m.webp", musicTime: 182 },
  { id: "201", title: "曲B", basePoint: 114, jacketLink: "b.webp", musicTime: 120 },
];
const REQ: FinalRunAnyRequest = { pt: 5_400, bonus: 250, maxScoreN: DEFAULT_MAX_SCORE_N, basePoints: [100, 114, 130] };
const RESULT = calculatePlanV6(1_000_000, 1_085_400, 5_400, 380_470, 250, false, ENVY_ID, MUSICS, {
  useMySekai: false,
});

function setup(initial: FinalRunAnyRequest) {
  return renderHook(({ req }) => useFinalRunAnySong(req, RESULT, MUSICS), { initialProps: { req: initial } });
}

async function done(h: ReturnType<typeof setup>) {
  await waitFor(() => expect(h.result.current?.status).toBe("done"));
  const s = h.result.current;
  if (!s || s.status !== "done") throw new Error("not done");
  return s;
}

describe("useFinalRunAnySong", () => {
  it("探している間は searching、終わると done で、まとめて回した結果と同じ候補が並ぶ", async () => {
    const h = setup(REQ);
    expect(h.result.current?.status).toBe("searching");
    const s = await done(h);
    expect(s.options).toEqual(planFinalRunAnySong(REQ));
    expect(s.option).toBe(s.options[0]);
    expect(s.plan).toBe(s.options[0].recommended[0]);
  });

  it("選んだ組は、採択中の基礎点をもう一度押しても消えない", async () => {
    const h = setup(REQ);
    let s = await done(h);
    const base = s.options[0].basePoint;
    // 推奨の先頭と違う組を選ぶ
    const chosen = s.options[0].plans.find((p) => p !== s.options[0].recommended[0]);
    if (!chosen) throw new Error("候補が1件しかない（前提が崩れた）");
    act(() => s.selectPlan(chosen));
    s = await done(h);
    expect(s.plan).toBe(chosen);
    act(() => s.selectBase(base));
    s = await done(h);
    expect(s.selectedPlan).toBe(chosen);
    expect(s.plan).toBe(chosen);
    // 別の基礎点を押したら、その基礎点の推奨に戻る
    const other = s.options[1];
    act(() => s.selectBase(other.basePoint));
    s = await done(h);
    expect(s.option?.basePoint).toBe(other.basePoint);
    expect(s.selectedPlan).toBeNull();
    expect(s.plan).toBe(other.recommended[0]);
  });

  it("新しい計算（request が替わる）では前の採択を使わず、先頭の基礎点の推奨に戻る", async () => {
    const h = setup(REQ);
    let s = await done(h);
    act(() => s.selectBase(s.options[1].basePoint));
    s = await done(h);
    expect(s.option?.basePoint).toBe(s.options[1].basePoint);
    h.rerender({ req: { ...REQ } });
    expect(h.result.current?.status).toBe("searching");
    s = await done(h);
    expect(s.option).toBe(s.options[0]);
    expect(s.selectedPlan).toBeNull();
  });
});
