/**
 * @vitest-environment jsdom
 *
 * ラストプレイ「希望Ptを稼ぐ」で希望Pt が組めないとき、「着地できません」の枠の 2 行目に
 * 何を変えれば組めるかを数字で出す（2026-12-20）。
 *
 * ★ 縛ること
 *   - 曲は問わない: 全曲の基礎点で、最小のボーナスと最小のスコア上限を出す
 *   - 曲を指定: その曲の基礎点で出す
 *   - 案内を探している間は 2 行目を出さない（古い文を出さない）
 *   - 案内の値を入れて計算し直すと、着地できる（枠が消える）
 * ★ 数字の根拠（現在 1,000,000・目標 1,031,022・希望 1,022 Pt・ボーナス 250%・上限 110 万）:
 *   基礎点130 は 407.5%（上限 110 万）か上限 250 万（250% のまま）で取れる。基礎点100 は 559.5% が要り、
 *   250% のままでは上限 300 万でも取れない（lib/finalRunHint.test.ts で planFinalRun と照合済み）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("./useAnalyzerMusics", () => ({
  useAnalyzerMusics: () => ({
    musics: [
      { id: "074", title: "独りんぼエンヴィー", basePoint: 100, basePointSource: "verified", musicTime: 74.8, jacketLink: "e.webp" },
      { id: "048", title: "メルト", basePoint: 130, basePointSource: "remote", musicTime: 182, jacketLink: "m.webp" },
      { id: "201", title: "曲B", basePoint: 114, basePointSource: "remote", musicTime: 120, jacketLink: "b.webp" },
    ],
    aliases: [],
    loading: false,
    error: null,
  }),
}));

import PointAnalyzer from "./PointAnalyzer";
import { resetProfilesForTest } from "../../lib/profiles";
import { chooseLastPlay, decideLastPlay, fillFirstInput, startSimulation } from "./testing/analyzerSteps";

afterEach(cleanup);
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
  localStorage.clear();
  resetProfilesForTest();
});

function calc({ bonus, anySong, maxScore }: { bonus: string; anySong: boolean; maxScore?: string }) {
  render(
    <MemoryRouter>
      <PointAnalyzer />
    </MemoryRouter>
  );
  fillFirstInput({ current: "1,000,000", target: "1,031,022", bonus, maxScore });
  startSimulation();
  chooseLastPlay({ mode: "earn", finalText: "1022", anySong });
  decideLastPlay();
}

const NOT_LANDED = "この条件では目標ちょうどに着地できません";
const alertText = () => screen.queryByRole("alert")?.textContent ?? null;

describe("希望Pt が組めないときの案内", () => {
  it("曲は問わない: ボーナス 407.5% 以上か、スコア上限 250 万", async () => {
    calc({ bonus: "250", anySong: true });
    await waitFor(() =>
      expect(alertText()).toBe(
        `${NOT_LANDED}ラストプレイの 1,022 Pt は、ボーナス 407.5% 以上にするか、スコア上限を 250 万に上げると組めます。`
      )
    );
  });

  it("曲を指定（既定のエビ・基礎点100）: その曲の基礎点で出す。探している間は 2 行目を出さない", async () => {
    calc({ bonus: "250", anySong: false });
    // 計算した直後（案内を探している間）は 1 行目だけ。古い文（「希望ポイントか楽曲を見直して」）は出さない
    expect(alertText()).toBe(NOT_LANDED);
    await waitFor(() =>
      expect(alertText()).toBe(`${NOT_LANDED}ラストプレイの 1,022 Pt は、ボーナス 559.5% 以上にすると組めます。`)
    );
  });

  it("案内のボーナス（407.5%）を入れると着地する", async () => {
    calc({ bonus: "407.5", anySong: true });
    await screen.findByText(/種類の基礎点で見つかりました/);
    expect(alertText()).toBeNull();
  });

  it("案内のスコア上限（250 万）を入れると着地する", async () => {
    calc({ bonus: "250", anySong: true, maxScore: "2500000" });
    await screen.findByText(/種類の基礎点で見つかりました/);
    expect(alertText()).toBeNull();
  });
});
