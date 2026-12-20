/**
 * @vitest-environment jsdom
 *
 * Step② ライブ調整の問いの流れ（2026-12-20、モードの切替タブを問いに言い換えた）。
 *
 * ★ 縛ること
 *   - 計算の直後は 1 問目だけを出す。結果の 1 枚も「ほかのやり方」もまだ出さない
 *   - 「使わない」のときだけ 2 問目を出す。「戻る」で 1 問目へ
 *   - 答えると「次にやること」が出る。中身（目標スコア）は「画像で保存」に渡る行と同じプラン
 *     （使う → 曲で合わせる、使わない＋そのまま → 編成で合わせる、
 *       使わない＋どちらでもよい → 両方のやり方の候補のうち所要が最短の案）
 *   - 「ほかのやり方」の「選ぶ」で 1 枚が替わり、画像の行も同じ物に替わる
 *   - 「やり直す」で 1 問目に戻る
 *   - 調整できないときは理由の 1 文だけを出し、1 枚は出さない
 *   - 画面に専門用語（端数・バルク・従来形式・採択中・主役・同一曲・狙い撃ち・放置）を出さない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../../../refresh/lib/planCanvas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../refresh/lib/planCanvas")>()),
  drawPlanCanvas: vi.fn(async () => {}),
}));
vi.mock("../../useAnalyzerMusics", () => ({
  useAnalyzerMusics: () => ({
    musics: [
      { id: "074", title: "独りんぼエンヴィー", basePoint: 100, basePointSource: "verified", musicTime: 74.8, jacketLink: "e.webp" },
      { id: "301", title: "曲D", basePoint: 103, basePointSource: "remote", musicTime: 95, jacketLink: "d.webp" },
      { id: "302", title: "曲E", basePoint: 104, basePointSource: "remote", musicTime: 91, jacketLink: "e2.webp" },
      { id: "303", title: "曲F", basePoint: 107, basePointSource: "remote", musicTime: 100, jacketLink: "f.webp" },
      { id: "304", title: "曲G", basePoint: 108, basePointSource: "remote", musicTime: 110, jacketLink: "g.webp" },
      { id: "048", title: "メルト", basePoint: 130, basePointSource: "remote", musicTime: 182, jacketLink: "m.webp" },
      { id: "202", title: "曲C", basePoint: 114, basePointSource: "remote", musicTime: 90, jacketLink: "c.webp" },
    ],
    aliases: [],
    loading: false,
    error: null,
  }),
}));

import PointAnalyzer from "../../PointAnalyzer";
import { drawPlanCanvas } from "../../../refresh/lib/planCanvas";
import { resetProfilesForTest } from "../../../../lib/profiles";

afterEach(cleanup);
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
let spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  localStorage.clear();
  resetProfilesForTest();
  vi.mocked(drawPlanCanvas).mockClear();
  spies = [
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:,"),
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}),
  ];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const type = (el: HTMLElement, v: string) => fireEvent.change(el, { target: { value: v } });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const queryButton = (name: string | RegExp) => screen.queryByRole("button", { name });
const step2 = () => screen.getByRole("heading", { name: "② ライブ調整" }).closest("section") as HTMLElement;
const card = () => within(step2()).queryByRole("article", { name: "次にやること" });

/** 例 B 相当（入力は Step② の監査の資料と同じ）。マイセカイを使うと Step② の残りが数百 Pt になる。 */
function calcWith({ bonus, mysekai, target = "23,600,000" }: { bonus: string; mysekai: boolean; target?: string }) {
  render(
    <MemoryRouter>
      <PointAnalyzer />
    </MemoryRouter>
  );
  type(document.getElementById("pa-current")!, "12,345,678");
  type(document.getElementById("pa-target")!, target);
  type(document.getElementById("pa-talent")!, "300,000");
  type(document.getElementById("pa-bonus")!, bonus);
  if (mysekai) fireEvent.click(screen.getByLabelText("マイセカイを利用する"));
  fireEvent.click(button("計算する"));
}

/** 1 枚の目標スコア（上から順）。 */
function cardScores(): { min: number; max: number }[] {
  const el = card();
  if (!el) return [];
  return [...el.querySelectorAll("span")]
    .map((s) => /^([\d,]+)〜([\d,]+)$/.exec(s.textContent ?? ""))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ min: Number(m[1].replace(/,/g, "")), max: Number(m[2].replace(/,/g, "")) }));
}

/** 「画像で保存」に渡った Step② の行の目標スコア。 */
async function exportedScores(): Promise<{ min: number; max: number }[]> {
  vi.mocked(drawPlanCanvas).mockClear();
  fireEvent.click(button("画像で保存"));
  await waitFor(() => expect(drawPlanCanvas).toHaveBeenCalledTimes(1));
  const rows = vi.mocked(drawPlanCanvas).mock.calls[0][1].rows as { time: string; scoreBand?: { min: number; max: number } }[];
  // 「調整」「調整 3回」「調整（編成そのまま）」のどれも Step② の行
  return rows.filter((r) => r.time.startsWith("調整") && r.scoreBand).map((r) => r.scoreBand!);
}

const JARGON = ["端数", "バルク", "従来形式", "採択中", "主役", "同一曲", "狙い撃ち", "放置", "編成変更なし", "▸"];

describe("問いの流れ", () => {
  it("計算の直後は 1 問目だけ。使わない → 2 問目、戻る → 1 問目", () => {
    calcWith({ bonus: "250", mysekai: true });
    const s = within(step2());
    expect(s.getByText("今のボーナス値を使いますか？")).toBeTruthy();
    expect(card()).toBeNull();
    expect(s.queryByText("ほかのやり方")).toBeNull();
    // 旧の切替タブは無い
    expect(queryButton("編成で合わせる")).toBeNull();
    expect(queryButton("曲で合わせる")).toBeNull();

    fireEvent.click(button(/^使わない/));
    expect(s.getByText("曲は今のままにしますか？")).toBeTruthy();
    expect(button(/^そのまま/).textContent).toContain("独りんぼエンヴィーのまま合わせます");
    fireEvent.click(button("戻る"));
    expect(s.getByText("今のボーナス値を使いますか？")).toBeTruthy();
  });

  it("使う → 曲で合わせる案の 1 枚。中身は画像の行と同じ。やり直すで 1 問目に戻る", async () => {
    calcWith({ bonus: "250", mysekai: true });
    fireEvent.click(button(/^使う/));
    expect(card()).not.toBeNull();
    expect(within(card()!).getAllByText("今の編成のまま").length).toBeGreaterThan(0);
    expect(cardScores().length).toBeGreaterThan(0);
    expect(cardScores()).toEqual(await exportedScores());
    expect(within(step2()).getByText("ボーナス 使う")).toBeTruthy();

    fireEvent.click(button("やり直す"));
    expect(card()).toBeNull();
    expect(within(step2()).getByText("今のボーナス値を使いますか？")).toBeTruthy();
  });

  it("使わない＋そのまま → 編成で合わせる案の 1 枚。中身は画像の行と同じ", async () => {
    calcWith({ bonus: "250", mysekai: true });
    fireEvent.click(button(/^使わない/));
    fireEvent.click(button(/^そのまま/));
    expect(card()).not.toBeNull();
    expect(within(card()!).getByText("独りんぼエンヴィー")).toBeTruthy();
    expect(cardScores().length).toBeGreaterThan(0);
    expect(cardScores()).toEqual(await exportedScores());
    expect(within(step2()).getByText("曲 そのまま")).toBeTruthy();
  });

  it.each([
    // 曲で合わせる側（曲F 1 回）が最短になる入力
    ["曲で合わせる側", { bonus: "250", mysekai: true }, "使う"],
    // 編成で合わせる側（エンヴィー 1 回・組み替え）が最短になる入力
    ["編成で合わせる側", { bonus: "250", mysekai: false, target: "12,347,178" }, "そのまま"],
  ] as const)(
    "使わない＋どちらでもよい: %sが最短の入力で、その案が 1 枚になる。画像の行も同じ。ほかのやり方に両側が並ぶ",
    async (_, input, same) => {
      calcWith(input);
      const minutes = () => Number(/約(\d+)分/.exec(card()?.textContent ?? "")?.[1]);
      fireEvent.click(button(/^使う/));
      const use = { scores: cardScores(), min: minutes() };
      fireEvent.click(button("やり直す"));
      fireEvent.click(button(/^使わない/));
      fireEvent.click(button(/^そのまま/));
      const keep = { scores: cardScores(), min: minutes() };
      fireEvent.click(button("やり直す"));
      fireEvent.click(button(/^使わない/));
      expect(button(/^どちらでもよい/)).toBeTruthy();
      expect(queryButton(/^変えてもよい/)).toBeNull();
      fireEvent.click(button(/^どちらでもよい/));

      const either = cardScores();
      expect(either.length).toBeGreaterThan(0);
      expect(either).toEqual(await exportedScores());
      expect(within(step2()).getByText("曲 どちらでもよい")).toBeTruthy();
      // 「そのまま」と「使う」の 1 枚より長くならない
      expect(minutes()).toBeLessThanOrEqual(Math.min(...[use.min, keep.min].filter((m) => m > 0)));
      // 曲を変えるボタンは出さない（曲もこちらで選ぶ）
      expect(queryButton("曲を変える")).toBeNull();
      // ほかのやり方には、1 枚と違う側の候補も入る
      const details = within(step2()).getByText("ほかのやり方").closest("details") as HTMLDetailsElement;
      const rows = within(details).getAllByRole("button", { name: /^選ぶ/ }).map((b) => b.getAttribute("aria-label") ?? "");
      expect(rows.length).toBeGreaterThan(0);
      if (same === "使う") {
        // 最短が曲で合わせる側なら、「使う」と同じ案になる（最短を選んだ結果）
        expect(either).toEqual(use.scores);
        expect(minutes()).toBe(use.min);
        // 曲で合わせる 1 枚に対し、編成で合わせる候補（エンヴィーで組み替え）が並ぶ
        expect(rows.some((r) => r.startsWith("選ぶ: 独りんぼエンヴィーで") && r.includes("に組み替え"))).toBe(true);
      } else {
        // 編成で合わせる側の 1 回の案（組み替えあり）。そのままの既定（3 回）より短い
        expect(within(card()!).getByText(/^ボーナス [\d.]+% に組み替え$/)).toBeTruthy();
        expect(minutes()).toBeLessThan(keep.min);
        expect(minutes()).toBeLessThan(use.min);
      }
    }
  );

  it.each([
    // 曲で合わせる候補が複数並ぶ入力（Step② の残り 1,500 Pt・マイセカイなし）
    ["編成で合わせる", { bonus: "250", mysekai: true }, [/^使わない/, /^そのまま/]],
    ["曲で合わせる", { bonus: "250", mysekai: false, target: "12,347,178" }, [/^使う/]],
    ["どちらでもよい", { bonus: "250", mysekai: true }, [/^使わない/, /^どちらでもよい/]],
  ] as const)("%s: ほかのやり方の「選ぶ」で 1 枚が替わり、画像の行も同じ物に替わる。元の案は一覧に残る", async (_, input, answers) => {
    calcWith(input);
    for (const a of answers) fireEvent.click(button(a));
    const before = cardScores();
    expect(before.length).toBeGreaterThan(0);
    const details = within(step2()).getByText("ほかのやり方").closest("details") as HTMLDetailsElement;
    const picks = within(details).getAllByRole("button", { name: /^選ぶ/ });
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.length).toBeLessThanOrEqual(3);
    fireEvent.click(picks[0]);
    const after = cardScores();
    expect(after).not.toEqual(before);
    expect(after).toEqual(await exportedScores());
    // 選び直す前の案（最後の回の目標スコア）が一覧に出ている
    const last = before[before.length - 1];
    expect(details.textContent).toContain(`${last.min.toLocaleString()}〜${last.max.toLocaleString()}`);
  });

  it("どちらでもよい: 曲で合わせる側の、使うの 1 枚とは別の案を選んでも、画像の行は 1 枚と同じ", async () => {
    // 曲で合わせる側（エンヴィー 1 回）が最短になり、ほかの曲の案も一覧に入る入力
    calcWith({ bonus: "150", mysekai: false, target: "12,346,000" });
    fireEvent.click(button(/^使う/));
    const usePrimary = cardScores();
    fireEvent.click(button("やり直す"));
    fireEvent.click(button(/^使わない/));
    fireEvent.click(button(/^どちらでもよい/));
    expect(cardScores()).toEqual(usePrimary);
    const details = within(step2()).getByText("ほかのやり方").closest("details") as HTMLDetailsElement;
    const more = within(details).queryByRole("button", { name: /^すべて見る|^上位/ });
    if (more) fireEvent.click(more);
    // 組み替えを含まない「…に替える」の行が、曲で合わせる側のほかの案
    const bRows = within(details)
      .getAllByRole("button", { name: /^選ぶ/ })
      .filter((b) => /に替える$/.test(b.getAttribute("aria-label") ?? "") && !(b.getAttribute("aria-label") ?? "").includes("組み替え"));
    expect(bRows.length).toBeGreaterThan(0);
    fireEvent.click(bRows[0]);
    const picked = cardScores();
    expect(picked.length).toBeGreaterThan(0);
    expect(picked).not.toEqual(usePrimary);
    expect(picked).toEqual(await exportedScores());
  });

  describe("どちらでもよいの並べ方（速い順／LB の少ない順）", () => {
    const lbOf = () => Number(/使うLB (\d+)個/.exec(card()?.textContent ?? "")?.[1]);
    const minutesOf = () => Number(/約(\d+)分/.exec(card()?.textContent ?? "")?.[1]);
    // 並べ方の切替は、まとまり「並べ方」の中の小さな文字のボタン 2 つ（選んでいる方は aria-pressed）
    const orderButton = (name: string) => {
      const g = within(step2()).queryByRole("group", { name: "並べ方" });
      return g ? within(g).queryByRole("button", { name }) : null;
    };
    const toEither = () => {
      fireEvent.click(button(/^使わない/));
      fireEvent.click(button(/^どちらでもよい/));
    };

    it("切替で 1 枚目が LB の少ない案に替わり、画像の行も替わる。速い順に戻すと元の案。控えはそのまま", async () => {
      // 速い順の 1 枚目は 1 回・LB 1 個、LB の少ない順は 3 回・LB 0 個になる入力
      calcWith({ bonus: "250", mysekai: false, target: "12,347,178" });
      toEither();
      expect(orderButton("速い順")?.getAttribute("aria-pressed")).toBe("true");
      const fast = { scores: cardScores(), lb: lbOf(), min: minutesOf() };
      expect(fast.lb).toBeGreaterThan(0);
      expect(fast.scores).toEqual(await exportedScores());

      fireEvent.click(orderButton("LB の少ない順")!);
      expect(orderButton("LB の少ない順")?.getAttribute("aria-pressed")).toBe("true");
      expect(lbOf()).toBeLessThan(fast.lb);
      expect(minutesOf()).toBeGreaterThanOrEqual(fast.min);
      expect(cardScores()).not.toEqual(fast.scores);
      expect(cardScores()).toEqual(await exportedScores());
      expect(within(step2()).getByText("曲 どちらでもよい")).toBeTruthy();

      fireEvent.click(orderButton("速い順")!);
      expect(cardScores()).toEqual(fast.scores);
    });

    it("どちらの並べ方でも、ほかのやり方の見える 3 行に、1 枚と違うやり方の案が入る。選ぶと画像の行も同じ", async () => {
      // 1 枚は編成で合わせる側。曲で合わせる側の案は、そのままの並びなら 3 行目より後になる入力
      calcWith({ bonus: "250", mysekai: false, target: "12,347,178" });
      toEither();
      const head = () => {
        const d = within(step2()).getByText("ほかのやり方").closest("details") as HTMLElement;
        return within(d).getAllByRole("button", { name: /^選ぶ/ }).slice(0, 3);
      };
      const labels = () => head().map((b) => b.getAttribute("aria-label") ?? "");
      // 速い順: 上 2 行は短い順の編成で合わせる案のまま、3 行目に曲で合わせる案
      expect(labels()[0]).toContain("組み替え");
      expect(labels()[1]).toContain("組み替え");
      expect(labels()[2]).toMatch(/^選ぶ: 今の編成のまま、.+に替える$/);
      fireEvent.click(orderButton("LB の少ない順")!);
      // LB の少ない順: 1 枚は編成をそのままにした案。3 行の中に曲で合わせる案（曲名に替える）が入る
      expect(labels().some((l) => /に替える$/.test(l) && !l.includes("組み替え"))).toBe(true);
      fireEvent.click(head().find((b) => /に替える$/.test(b.getAttribute("aria-label") ?? ""))!);
      expect(cardScores()).toEqual(await exportedScores());
    });

    it("手で選んだ案は、並べ方を替えるとその並びの先頭に戻る", () => {
      calcWith({ bonus: "250", mysekai: false, target: "12,347,178" });
      toEither();
      fireEvent.click(orderButton("LB の少ない順")!);
      const lbFirst = cardScores();
      fireEvent.click(orderButton("速い順")!);
      const details = within(step2()).getByText("ほかのやり方").closest("details") as HTMLDetailsElement;
      fireEvent.click(within(details).getAllByRole("button", { name: /^選ぶ/ })[0]);
      fireEvent.click(orderButton("LB の少ない順")!);
      expect(cardScores()).toEqual(lbFirst);
    });

    it("切替が 1 枚目も見える行も変えないときと、どちらでもよい以外の答えでは、切替を出さない", () => {
      // 速い順の 1 枚目が LB 0 個で、上位の並びも同じになる入力
      calcWith({ bonus: "250", mysekai: true });
      toEither();
      expect(card()).not.toBeNull();
      expect(orderButton("速い順")).toBeNull();
      cleanup();
      calcWith({ bonus: "250", mysekai: false, target: "12,347,178" });
      fireEvent.click(button(/^使う/));
      expect(orderButton("速い順")).toBeNull();
      fireEvent.click(button("やり直す"));
      fireEvent.click(button(/^使わない/));
      fireEvent.click(button(/^そのまま/));
      expect(orderButton("速い順")).toBeNull();
    });
  });

  it("画面に専門用語を出さない", () => {
    calcWith({ bonus: "250", mysekai: true });
    const again = (second: RegExp) => () => {
      fireEvent.click(button("やり直す"));
      fireEvent.click(button(/^使わない/));
      fireEvent.click(button(second));
    };
    for (const go of [() => fireEvent.click(button(/^使う/)), again(/^そのまま/), again(/^どちらでもよい/)]) {
      go();
      const text = step2().textContent ?? "";
      for (const w of JARGON) expect(text).not.toContain(w);
    }
  });
});

describe("調整できないとき", () => {
  it("理由の 1 文だけを出し、1 枚は出さない（残りが大きく、どちらのやり方でも合わせられない）", () => {
    calcWith({ bonus: "250", mysekai: false });
    fireEvent.click(button(/^使う/));
    expect(card()).toBeNull();
    expect(step2().textContent).toMatch(/回以上のライブが要り、上限の \d+ 回を超えます。/);
    fireEvent.click(button("やり直す"));
    fireEvent.click(button(/^使わない/));
    fireEvent.click(button(/^そのまま/));
    expect(card()).toBeNull();
    expect(step2().textContent).toMatch(/は、0〜\d+炊きでは合わせられません。/);
    // どちらでも合わせられないので、もう片方へ移るボタンは出さない
    expect(queryButton("今の編成のまま、曲で合わせる")).toBeNull();
    expect(queryButton("ボーナスを組み替えて合わせる")).toBeNull();
  });
});
