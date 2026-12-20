/**
 * @vitest-environment jsdom
 *
 * ラストプレイ「曲は問わない」（v1.37.0、利用者の要望「希望ポイントがあるだけで曲は何でもよいパターン」）。
 *
 * ★ 縛ること
 *   - 「曲は問わない」を選ばない限り、今までと同じ表示・同じ画像（選んだ曲の行）になる
 *   - 選ぶと、曲を選ばずに計算でき、取れる基礎点ごとに候補が並ぶ（取れない基礎点は出ない）
 *   - 隠れた曲（既定のエビ）で取れなくても、別の基礎点で取れれば「着地できません」を出さない
 *   - 採択した基礎点の曲と組で画像の最後の行が描かれる。基礎点を替えれば行も替わる
 *   - Step② の曲・モードを替える再計算で、選んだ基礎点が消えない
 *   - どの基礎点でも取れないときは、専用の文で案内し、画像は出さない
 *   - 探している間は「着地できません」を出さない
 * ★ 2026-12-20（入力画面 V5）: ラストプレイは「シミュレーション開始」のあとの質問で聞き、「決定」で計算する。
 *   エビの自動割当の案内は見出しの i の中へ移った。手順だけ合わせた（確かめる中身は同じ）。
 * ★ 数字の根拠（ボーナス0・スコア上限 1,100,000）: 156 Pt は基礎点100 では最大 155 で届かず、
 *   基礎点130 はスコア 400,000〜（係数120）、基礎点114 はスコア 740,000〜（係数137）で取れる。
 *   推奨の物差し（ボーナスの距離は同じ0 → 必要スコアが低い順）で 130 が先頭になる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// 画像の描画は jsdom で動かないので、描画に渡すデータだけを受け取る
vi.mock("../refresh/lib/planCanvas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../refresh/lib/planCanvas")>()),
  drawPlanCanvas: vi.fn(async () => {}),
}));
vi.mock("./useAnalyzerMusics", () => ({
  useAnalyzerMusics: () => ({
    musics: [
      { id: "074", title: "独りんぼエンヴィー", basePoint: 100, basePointSource: "verified", musicTime: 74.8, jacketLink: "e.webp" },
      { id: "048", title: "メルト", basePoint: 130, basePointSource: "remote", musicTime: 182, jacketLink: "m.webp" },
      { id: "201", title: "曲B", basePoint: 114, basePointSource: "remote", musicTime: 120, jacketLink: "b.webp" },
      { id: "202", title: "曲C", basePoint: 114, basePointSource: "remote", musicTime: 90, jacketLink: "c.webp" },
    ],
    aliases: [],
    loading: false,
    error: null,
  }),
}));

import PointAnalyzer from "./PointAnalyzer";
import { drawPlanCanvas } from "../refresh/lib/planCanvas";
import { resetProfilesForTest } from "../../lib/profiles";
import { chooseLastPlay, decideLastPlay, fillFirstInput, startSimulation } from "./testing/analyzerSteps";

afterEach(cleanup);
let spies: { mockRestore: () => void }[] = [];
// 計算後に結果へスクロールする処理が jsdom に無い scrollIntoView を呼ぶので、何もしないものを置く
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
  localStorage.clear();
  resetProfilesForTest();
  vi.mocked(drawPlanCanvas).mockClear();
  // 描画のあとの書き出し（PNG にしてリンクを押す）は jsdom に無いので、何もしないものに替える
  spies = [
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:,"),
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}),
  ];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const queryButton = (name: string | RegExp) => screen.queryByRole("button", { name });

function fill(finalPt: string, { anySong }: { anySong: boolean }) {
  render(
    <MemoryRouter>
      <PointAnalyzer />
    </MemoryRouter>
  );
  fillFirstInput({ current: "1,000,000", target: String(1_030_000 + Number(finalPt)), bonus: "0" });
  startSimulation();
  chooseLastPlay({ mode: "earn", finalText: finalPt, anySong });
}

/** ラストプレイの質問の「決定」で計算する（旧「計算する」）。 */
const calc = decideLastPlay;

/** ラストプレイの見出しの i（エビの自動割当の案内）を開いておく。 */
function openLastPlayInfo() {
  const b = button("ラストプレイの補足");
  if (b.getAttribute("aria-expanded") !== "true") fireEvent.click(b);
}

/** 画像で保存を押し、描画に渡った最後の行（ラストプレイ）を返す。 */
async function exportedLastRow() {
  vi.mocked(drawPlanCanvas).mockClear();
  fireEvent.click(button("画像で保存"));
  await waitFor(() => expect(drawPlanCanvas).toHaveBeenCalledTimes(1));
  const rows = vi.mocked(drawPlanCanvas).mock.calls[0][1].rows;
  return rows[rows.length - 1];
}

const searchDone = () => screen.findByText(/種類の基礎点で見つかりました/);
const notLanded = () => screen.queryByText("この条件では目標ちょうどに着地できません");

describe("「曲は問わない」を選ばないとき（既定）", () => {
  it("今までどおり、選んだ曲（既定のエビ）の行で画像を描く", async () => {
    fill("120", { anySong: false });
    calc();
    expect(screen.queryByText(/種類の基礎点で/)).toBeNull();
    const row = await exportedLastRow();
    expect(row.label).toBe("独りんぼエンヴィー（基礎点100）");
    expect(row.scoreBand).toEqual({ min: 400_000, max: 419_999 }); // 係数120
  });

  it("質問の画面: 「希望Ptを稼ぐ」のときだけ切り替えが出て、曲を選ぶ欄は「曲を選ぶ」のときだけ出る", () => {
    fill("120", { anySong: false });
    openLastPlayInfo();
    expect(queryButton("曲を選択")).not.toBeNull();
    expect(screen.queryByText(/未選択曲はエビ（基礎点100）を自動割当します/)).not.toBeNull();
    fireEvent.click(button("曲は問わない"));
    expect(queryButton("曲を選択")).toBeNull();
    // 曲を割り当てないので、エビの自動割当の案内は出さない
    expect(screen.queryByText(/未選択曲はエビ（基礎点100）を自動割当します/)).toBeNull();
    // スコア0でクリアは曲が要るので、切り替えを出さず曲の欄を出す
    fireEvent.click(button("スコア0でクリア"));
    expect(queryButton("曲は問わない")).toBeNull();
    expect(queryButton("曲を選択")).not.toBeNull();
  });
});

describe("「曲は問わない」を選んだとき", () => {
  it("曲を選ばずに計算でき、取れる基礎点だけを並べ、先頭の基礎点の曲と組で画像を描く", async () => {
    fill("156", { anySong: true });
    calc();
    // 探している間は「着地できません」を出さない
    expect(screen.getByRole("status").textContent).toContain("探しています");
    expect(notLanded()).toBeNull();
    await searchDone();
    // 基礎点100 は取れないので出ない。エビで取れなくても着地扱い
    expect(queryButton(/基礎点 100/)).toBeNull();
    expect(notLanded()).toBeNull();
    expect(button(/基礎点 130/).getAttribute("aria-pressed")).toBe("true");
    expect(button(/基礎点 114/).getAttribute("aria-pressed")).toBe("false");
    const row = await exportedLastRow();
    expect(row.label).toBe("メルト（基礎点130）");
    expect(row.scoreBand).toEqual({ min: 400_000, max: 419_999 });
    expect(row.lb).toBe(0);
    expect(row.bonusLabel).toBe("ボーナス0%");
  });

  it("基礎点を替えると、その基礎点の代表曲（短い曲）と組で描き、曲は同じ基礎点の中で替えられる", async () => {
    fill("156", { anySong: true });
    calc();
    await searchDone();
    fireEvent.click(button(/基礎点 114/));
    expect(button(/基礎点 114/).getAttribute("aria-pressed")).toBe("true");
    let row = await exportedLastRow();
    expect(row.label).toBe("曲C（基礎点114）"); // 90秒の曲C が代表
    expect(row.scoreBand).toEqual({ min: 740_000, max: 759_999 });

    fireEvent.click(button("曲を変える"));
    const dialog = screen.getByRole("dialog");
    // 同じ基礎点の曲だけを出す
    const choices = within(dialog).getAllByRole("button").filter((b) => b.querySelector("img"));
    expect(choices.map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("曲B")]));
    expect(choices.some((b) => b.textContent?.includes("メルト"))).toBe(false);
    fireEvent.click(choices.find((b) => b.textContent?.includes("曲B"))!);
    row = await exportedLastRow();
    expect(row.label).toBe("曲B（基礎点114）");
  });

  it("Step② のモードを替える再計算で、選んだ基礎点が消えない（探し直さない）", async () => {
    fill("156", { anySong: true });
    calc();
    await searchDone();
    fireEvent.click(button(/基礎点 114/));
    // Step② のモードは問いで選ぶ（2026-12-20）。「使う」＝今の編成のまま曲で合わせる（旧「曲で合わせる」）
    fireEvent.click(button(/^使う/));
    expect(screen.queryByRole("status")).toBeNull();
    expect(button(/基礎点 114/).getAttribute("aria-pressed")).toBe("true");
    expect((await exportedLastRow()).label).toBe("曲C（基礎点114）");
  });

  it("どの基礎点でも取れないときは専用の文で案内し、画像は出さない", async () => {
    fill("53", { anySong: true });
    calc();
    await screen.findByText(/どの基礎点の曲でも 53 Pt/);
    // 警告の 2 行目（何を変えれば組めるかの案内）は、案内を探し終えてから出る（2026-12-20）
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("どの基礎点の曲でも"));
    expect(screen.getByText("目標に届いていないため画像は出力できません。")).toBeTruthy();
    expect(queryButton("画像で保存")).toBeNull();
  });
});

describe("見出しと説明・ランダムに選曲", () => {
  it("見出しは短く、見つかった文に探索範囲や並べ方の説明を付けない", async () => {
    fill("156", { anySong: true });
    calc();
    const found = await searchDone();
    expect(found.textContent).toBe("2 種類の基礎点で見つかりました。");
    expect(screen.getByText("③ ラストプレイ（156・未指定）")).toBeTruthy();
    expect(document.body.textContent).not.toContain("探索");
  });

  it("「ランダムに選曲」は同じ基礎点の別の曲に替える。何度でも押せ、曲が1つしかない基礎点では押せない", async () => {
    fill("156", { anySong: true });
    calc();
    await searchDone();
    // 基礎点130 はメルトだけなので押せない
    expect((button("ランダムに選曲") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button(/基礎点 114/));
    expect((await exportedLastRow()).label).toBe("曲C（基礎点114）");
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    fireEvent.click(button("ランダムに選曲"));
    expect((await exportedLastRow()).label).toBe("曲B（基礎点114）");
    fireEvent.click(button("ランダムに選曲"));
    expect((await exportedLastRow()).label).toBe("曲C（基礎点114）");
    random.mockRestore();
  });
});
