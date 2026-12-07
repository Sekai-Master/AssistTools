/**
 * @vitest-environment jsdom
 *
 * 休憩中のオートが回数の上限で止まったとき、「4:00 以降にかけ直せば +N 回」を出す
 * （外部の監査 D-C4 の直しの続き。案内を出すのは 2026-12-07 に Nori が決めた）。
 *
 * ★ 上限で止まったオートは 4:00 を過ぎても再開しない（autoPlan.ts）。休憩が 4:00 をまたぐなら、
 *   利用者がかけ直せば回せるので、その回数と Pt の見込みを 1 行で出す。落とした分が無いとき・
 *   4:00 をまたがないときは出さない。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PlanTimeline, type AutoRuntimeInput } from "./PlanTimeline";
import type { Segment } from "./lib/timeline";

afterEach(cleanup);

const AUTO: AutoRuntimeInput = { cycleSec: 225, ptPerPlay: 69_125, taki: 10, dailyCap: 10, usedToday: 0 };
const POINTS = { startPoints: 0, hourlyRate: 1_000_000, refTaki: 10, mySekaiUnitPt: 0 };

const draw = (startTime: string, restMinutes: number, extra: Segment[] = []) => {
  const segments: Segment[] = [{ id: "r", kind: "rest", minutes: restMinutes, auto: {} }, ...extra];
  render(
    <PlanTimeline
      toolId="plan"
      selectedSong={undefined}
      overhead={20}
      startPercent={0}
      ratePerHour={28}
      points={POINTS}
      auto={AUTO}
      segments={segments}
      setSegments={() => {}}
      startTime={startTime}
      setStartTime={() => {}}
    />,
  );
};

const RESUME = /4:00以降にオートをかけ直せば/;

describe("上限で止まったオートの、かけ直しの案内", () => {
  it("03:00 から 5 時間の休憩・上限 10 回なら、4:00 以降にかけ直して +10 回（+約 691,250pt）と出す", () => {
    draw("03:00", 300);
    const line = screen.getByText(RESUME);
    expect(line.textContent).toBe(
      "上限で止まります。4:00以降にオートをかけ直せば+10回（+約691,250pt）",
    );
    // 案内であって警告ではないので、警告の印は付けない
    expect(line.textContent).not.toContain("⚠");
  });

  it("上限で落とした分が無ければ出さない（10:00 から 30 分の休憩は 8 回で、上限 10 回に届かない）", () => {
    draw("10:00", 30);
    expect(screen.queryByText(RESUME)).toBeNull();
  });

  it("後ろの休憩が 4:00 以降の回数を使い切るなら出さない（かけ直しても合計は増えない）", () => {
    // 03:00 から 2 時間の休憩（上限 10 で止まる）と、05:00 から 1 時間のオートの休憩
    draw("03:00", 120, [{ id: "r2", kind: "rest", minutes: 60, auto: {} }]);
    expect(screen.getAllByText(/1日の回数上限で/).length).toBeGreaterThan(0);
    expect(screen.queryByText(RESUME)).toBeNull();
  });

  it("上限で止まっても、休憩が 4:00 をまたがなければ出さない", () => {
    draw("10:00", 300);
    // 上限で落とした警告は出ている（オートの計画は描けている）が、かけ直しの案内は出ない
    expect(screen.getByText(/1日の回数上限で/)).toBeTruthy();
    expect(screen.queryByText(RESUME)).toBeNull();
  });
});
