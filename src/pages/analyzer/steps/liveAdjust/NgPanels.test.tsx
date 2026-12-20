/**
 * @vitest-environment jsdom
 *
 * Step② の「合わせられない」の 1 文（NgPanels.tsx）。
 *
 * ★ 縛ること
 *   - 答えた側が組めるなら何も出さない
 *   - 理由（炊き数の範囲・必要な回数と上限・1 回の最小 Pt）を 1 文で出す
 *   - もう片方で組めるときだけ、問いの言葉のボタンを 1 つ出し、押すとそちらへ移る
 *   - 「モード」という呼び名を出さない
 *   - どちらでもよい（either）: どちらかで組めれば何も出さない。どちらも組めなければ両方の理由を出し、ボタンは出さない
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CalculationResultV6 } from "../../lib/calculator";
import type { MultiLiveAdjustResult } from "../../lib/multiLiveAdjust";
import { AdjustmentNgPanels } from "./NgPanels";

afterEach(cleanup);

type Live = CalculationResultV6["liveAdjustment"];
const ngA = { requiredPt: 1234, maxLiveBonus: 10, plans: [], status: "NG" } as unknown as Live;
const okA = { ...ngA, targetScoreRange: { min: 0, max: 19_999 } } as unknown as Live;
const overCap = { status: "NG", reason: "OVER_CAP", requiredLiveCount: 457, liveCountCap: 50, plans: [] } as unknown as MultiLiveAdjustResult;
const tooSmall = { status: "NG", reason: "NO_EXACT", landability: "UNREACHABLE", minPtPerLive: 2000, plans: [] } as unknown as MultiLiveAdjustResult;
const okB = { status: "OK", plans: [{}] } as unknown as MultiLiveAdjustResult;

describe("合わせられないときの 1 文", () => {
  it("答えた側が組めるなら何も出さない", () => {
    const { container } = render(<AdjustmentNgPanels live={okA} multi={overCap} mode="songFixed" onSwitchMode={() => {}} />);
    expect(container.textContent).toBe("");
  });

  it("編成で合わせる: 炊き数の範囲。曲で合わせれば組めるならボタンでそちらへ", () => {
    const go = vi.fn();
    render(<AdjustmentNgPanels live={ngA} multi={okB} mode="songFixed" onSwitchMode={go} />);
    expect(screen.getByText("1,234 Pt は、0〜10炊きでは合わせられません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "今の編成のまま、曲で合わせる" }));
    expect(go).toHaveBeenCalledWith("bonusFixed");
    expect(document.body.textContent).not.toContain("モード");
  });

  it("曲で合わせる: 回数の上限、1 回の最小 Pt。編成で組めるならボタン", () => {
    const go = vi.fn();
    render(<AdjustmentNgPanels live={okA} multi={overCap} mode="bonusFixed" onSwitchMode={go} />);
    expect(screen.getByText("合わせるには 457 回以上のライブが要り、上限の 50 回を超えます。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ボーナスを組み替えて合わせる" }));
    expect(go).toHaveBeenCalledWith("songFixed");
    cleanup();
    render(<AdjustmentNgPanels live={ngA} multi={tooSmall} mode="bonusFixed" onSwitchMode={go} />);
    expect(screen.getByText("1,234 Pt は、1 回のライブで入る最小の 2,000 Pt より少ないため合わせられません。")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("どちらでもよい: どちらかで組めれば何も出さず、どちらも組めなければ両方の理由を出す", () => {
    const { container } = render(<AdjustmentNgPanels live={ngA} multi={okB} mode="songFixed" either onSwitchMode={() => {}} />);
    expect(container.textContent).toBe("");
    cleanup();
    render(<AdjustmentNgPanels live={ngA} multi={overCap} mode="songFixed" either onSwitchMode={() => {}} />);
    expect(screen.getByText("1,234 Pt は、0〜10炊きでは合わせられません。")).toBeTruthy();
    expect(screen.getByText("合わせるには 457 回以上のライブが要り、上限の 50 回を超えます。")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
