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

const draw = (
  startTime: string,
  restMinutes: number,
  extra: Segment[] = [],
  auto: AutoRuntimeInput = AUTO,
) => {
  const segments: Segment[] = [{ id: "r", kind: "rest", minutes: restMinutes, auto: {} }, ...extra];
  render(
    <PlanTimeline
      toolId="plan"
      selectedSong={undefined}
      overhead={20}
      startPercent={0}
      ratePerHour={28}
      points={POINTS}
      auto={auto}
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

/**
 * ★ PR #312 のレビューの指摘（2026-12-07）。droppedByCap にはかけ直せば回せる回も入るので、
 *   そのまま「1日の回数上限で30回は回せません（石でもライボでも増えません）」と出すと、
 *   すぐ下の「かけ直せば+10回」と矛盾する。警告は本当に取り戻せない回数で出す。
 */
describe("上限の警告とかけ直しの案内を食い違わせない", () => {
  it("03:00 から 5 時間（80 回ぶん）・上限 10 回なら、警告は取り戻せない 60 回（落とした 70 回からかけ直せる 10 回を引く）", () => {
    draw("03:00", 300);
    const warning = screen.getByText(/1日の回数上限で/);
    expect(warning.textContent).toContain("1日の回数上限で60回は回せません");
    expect(warning.textContent).not.toContain("70回");
  });

  it("かけ直しの見込みが無ければ、警告は落とした回数のまま", () => {
    // 10:00 から 5 時間（80 回ぶん）・上限 10 回。4:00 をまたがないので 70 回は取り戻せない
    draw("10:00", 300);
    expect(screen.getByText(/1日の回数上限で/).textContent).toContain("1日の回数上限で70回は回せません");
  });
});

/**
 * ★ 休憩の始めにその日の回数が残っていない（1 回も回せない）ときは、オートは「止まる」のではなく
 *   始められない。言い方を変える（PR #312 のレビューの指摘）。
 */
describe("その日の回数を使い切っているとき", () => {
  it("「今日の回数は使い切っています。4:00以降にオートをかければ+N回」と出す", () => {
    draw("03:00", 120, [], { ...AUTO, usedToday: 10 });
    const line = screen.getByText(/4:00以降にオートをかければ/);
    expect(line.textContent).toBe(
      "今日の回数は使い切っています。4:00以降にオートをかければ+10回（+約691,250pt）",
    );
    expect(screen.queryByText(/上限で止まります/)).toBeNull();
  });
});
