/**
 * @vitest-environment jsdom
 *
 * 入力画面 V5（2026-12-20、Nori 承認の試作）。
 *
 * ★ 縛ること
 *   - 初回: 数字 3 つ →「シミュレーション開始」→ ラストプレイの質問 → 計算 → 答えの一覧＋結果
 *     （開始では目標・ボーナスの検証、質問の「決定」では希望Ptの検証。文言は計算するボタンのときと同じ）
 *   - 質問の 3 択: 指定しないは押した時点で計算、希望Ptを稼ぐは曲の行と希望Pt、スコア0でクリアは曲の行だけ
 *   - 2 回目以降: 答えの一覧が最初から出て、前回の結果も最初から出ている。行を押すとその項目だけ直せる。
 *     開始は質問を聞き直さずに計算し、前回の結果を確認なしで置き換える。「やり直す」で初回に戻る
 *   - 保存はこの端末だけ（キーにバージョン）。壊れた・古い値は黙って初回の扱い
 *   - マイセカイ「使う」のときだけ総合力。使わないなら総合力なしで計算できる
 *   - 編成を登録してあれば、総合力とボーナスは編成の値が入る（保存の値より優先）
 *   - i は押したときだけ補足を出し、もう一度押すか外を押すと閉じる
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../refresh/lib/planCanvas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../refresh/lib/planCanvas")>()),
  drawPlanCanvas: vi.fn(async () => {}),
}));
vi.mock("./useAnalyzerMusics", () => ({
  useAnalyzerMusics: () => ({
    musics: [
      { id: "074", title: "独りんぼエンヴィー", basePoint: 100, basePointSource: "verified", musicTime: 74.8, jacketLink: "e.webp" },
      { id: "048", title: "メルト", basePoint: 130, basePointSource: "remote", musicTime: 182, jacketLink: "m.webp" },
      { id: "202", title: "曲C", basePoint: 114, basePointSource: "remote", musicTime: 90, jacketLink: "c.webp" },
    ],
    aliases: [],
    loading: false,
    error: null,
  }),
}));

import PointAnalyzer from "./PointAnalyzer";
import { drawPlanCanvas } from "../refresh/lib/planCanvas";
import { createProfile, resetProfilesForTest } from "../../lib/profiles";
import { ANALYZER_STORAGE_KEY, type AnalyzerAnswers } from "./input/answerStorage";
import {
  chooseLastPlay,
  chooseMySekai,
  decideLastPlay,
  decideSheet,
  fillFirstInput,
  openSheet,
  startSimulation,
} from "./testing/analyzerSteps";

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
const question = () => screen.queryByRole("heading", { name: "ラストプレイはどうしますか？" });
const resultHeading = () => screen.queryByRole("heading", { name: /^(前回|今回)の結果（/ });
const answerList = () => screen.queryByRole("region", { name: "前回の答え" });
/** 一覧の行（ボタン）。名前は「ラベル＋値」 */
const row = (label: string) => within(answerList()!).getByRole("button", { name: new RegExp(`^${label}`) });

function renderPage() {
  return render(
    <MemoryRouter>
      <PointAnalyzer />
    </MemoryRouter>
  );
}

/** 残り 3,456 Pt の小さな例（エビだけで組める）。 */
const SMALL = { current: "1,000,000", target: "1,003,456", bonus: "150" };

const SAVED_AT = new Date(2026, 11, 20, 17, 30).getTime();
const ANSWERS: AnalyzerAnswers = {
  current: "1000000",
  target: "1003456",
  bonus: "150",
  useMySekai: false,
  talent: "",
  boost: true,
  maxScore: "",
  lastPlayMode: "none",
  finalText: "",
  lastPlaySongId: "074",
  lastPlayAnySong: false,
};
function seed(answers: Partial<AnalyzerAnswers> = {}, at = SAVED_AT) {
  localStorage.setItem(ANALYZER_STORAGE_KEY, JSON.stringify({ v: 1, at, answers: { ...ANSWERS, ...answers } }));
}
const stored = () => JSON.parse(localStorage.getItem(ANALYZER_STORAGE_KEY) ?? "null");

/** 画像で保存を押し、描画に渡った行を返す。 */
async function exportedRows() {
  vi.mocked(drawPlanCanvas).mockClear();
  fireEvent.click(button("画像で保存"));
  await waitFor(() => expect(drawPlanCanvas).toHaveBeenCalledTimes(1));
  return vi.mocked(drawPlanCanvas).mock.calls[0][1].rows;
}

describe("初回: 開始 → ラストプレイの質問 → 結果", () => {
  it("入力画面は数字 3 つとやり方の設定 2 行だけ。開始で質問へ移り、まだ計算しない", () => {
    renderPage();
    expect(document.getElementById("pa-current")).toBeTruthy();
    expect(document.getElementById("pa-target")).toBeTruthy();
    expect(document.getElementById("pa-bonus")).toBeTruthy();
    // 総合力・スコア上限・ラストプレイは入力画面に直置きしない
    expect(document.getElementById("pa-talent")).toBeNull();
    expect(document.getElementById("pa-max-score")).toBeNull();
    expect(queryButton("希望Ptを稼ぐ")).toBeNull();
    expect(button("マイセカイ: 使わない")).toBeTruthy();
    expect(button("詳細: 既定")).toBeTruthy();
    expect(queryButton("計算する")).toBeNull();

    fillFirstInput(SMALL);
    startSimulation();
    expect(question()).toBeTruthy();
    expect(document.getElementById("pa-current")).toBeNull();
    expect(resultHeading()).toBeNull();
    expect(stored()).toBeNull();
  });

  it("「指定しない」は押した時点で計算し、答えの一覧と今回の結果を出して保存する", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(SAVED_AT);
    renderPage();
    fillFirstInput(SMALL);
    startSimulation();
    chooseLastPlay({ mode: "none" });
    now.mockRestore();
    expect(question()).toBeNull();
    expect(answerList()).toBeTruthy();
    expect(row("ポイント").textContent).toContain("1,000,000→1,003,456");
    expect(row("ラストプレイ").textContent).toContain("指定しない");
    expect(resultHeading()!.textContent).toBe("今回の結果（12/20 17:30）");
    expect(screen.getByRole("heading", { name: "② ライブ調整" })).toBeTruthy();
    expect(stored()).toMatchObject({ v: 1, at: SAVED_AT, answers: { current: "1,000,000", target: "1,003,456", lastPlayMode: "none" } });
  });

  it("開始の時点で目標・ボーナスを検証し、通らなければ質問へ進まない（文言は計算するボタンと同じ）", () => {
    renderPage();
    fillFirstInput({ ...SMALL, target: "999" });
    startSimulation();
    expect(question()).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("目標ポイントは現在ポイントより大きくしてください。");
    type(document.getElementById("pa-target")!, "1,003,456");
    type(document.getElementById("pa-bonus")!, "1001");
    startSimulation();
    expect(question()).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("イベントボーナスは0〜1000%で入力してください。");
  });

  it("質問の「戻る」で入力画面へ戻り、入れた値は残る", () => {
    renderPage();
    fillFirstInput(SMALL);
    startSimulation();
    fireEvent.click(button("戻る"));
    expect(question()).toBeNull();
    expect((document.getElementById("pa-current") as HTMLInputElement).value).toBe("1,000,000");
  });
});

describe("ラストプレイの 3 択", () => {
  function toQuestion() {
    renderPage();
    fillFirstInput(SMALL);
    startSimulation();
  }

  it("希望Ptを稼ぐ: カードの下に曲の行と希望Ptが開き、検証は計算するボタンと同じ文言。決定で計算する", async () => {
    toQuestion();
    fireEvent.click(button("希望Ptを稼ぐ"));
    expect(button("希望Ptを稼ぐ").getAttribute("aria-expanded")).toBe("true");
    expect(button("曲を選択")).toBeTruthy();
    expect(screen.getByText("独りんぼエンヴィー")).toBeTruthy();
    expect(screen.getByPlaceholderText("例: 1005（無ければ0）")).toBeTruthy();

    decideLastPlay();
    expect(screen.getByRole("alert").textContent).toBe("ラストプレイの希望ポイントを入力してください。");
    expect(question()).toBeTruthy();
    type(document.getElementById("pa-final")!, "5000");
    decideLastPlay();
    expect(screen.getByRole("alert").textContent).toBe("最終獲得希望ポイントが差分を超えています。");
    // 直し始めたら、前の誤りの文は消す（次の決定でまた確かめる）
    type(document.getElementById("pa-final")!, "50");
    expect(screen.queryByRole("alert")).toBeNull();

    type(document.getElementById("pa-final")!, "120");
    decideLastPlay();
    expect(question()).toBeNull();
    expect(row("ラストプレイ").textContent).toContain("希望Ptを稼ぐ（120 Pt）");
    const rows = await exportedRows();
    expect(rows[rows.length - 1].label).toBe("独りんぼエンヴィー（基礎点100）");
  });

  it("スコア0でクリア: 曲の行だけが開き（希望Ptは出ない）、決定で計算する", () => {
    toQuestion();
    fireEvent.click(button("スコア0でクリア"));
    expect(button("曲を選択")).toBeTruthy();
    expect(screen.queryByPlaceholderText("例: 1005（無ければ0）")).toBeNull();
    expect(queryButton("曲は問わない")).toBeNull();
    decideLastPlay();
    expect(question()).toBeNull();
    expect(row("ラストプレイ").textContent).toContain("スコア0でクリア");
    expect(stored().answers.lastPlayMode).toBe("scoreZero");
  });

  it("曲は「曲を選択」の窓（SongSearchModal）で選び、選んだ曲で計算する", async () => {
    toQuestion();
    chooseLastPlay({ mode: "earn", finalText: "130" });
    fireEvent.click(button("曲を選択"));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getAllByRole("button").find((b) => b.textContent?.includes("メルト"))!);
    expect(screen.getByText("メルト")).toBeTruthy();
    decideLastPlay();
    const rows = await exportedRows();
    expect(rows[rows.length - 1].label).toBe("メルト（基礎点130）");
    expect(stored().answers.lastPlaySongId).toBe("048");
  });
});

describe("2 回目以降: 答えの一覧と前回の結果", () => {
  it("一覧と前回の結果が最初から出て、現在ポイントだけ薄い字。開始は質問を聞かずに計算し、結果を置き換える", () => {
    seed({ lastPlayMode: "earn", finalText: "120" });
    renderPage();
    expect(document.getElementById("pa-current")).toBeNull();
    expect(row("ポイント").textContent).toContain("1,000,000→1,003,456");
    expect(row("イベントボーナス").textContent).toContain("150%");
    expect(row("マイセカイ").textContent).toContain("使わない");
    expect(row("ラストプレイ").textContent).toContain("希望Ptを稼ぐ（120 Pt）");
    expect(row("詳細").textContent).toContain("既定");
    const current = within(row("ポイント")).getByText("1,000,000");
    expect(current.className).toContain("text-slate-500");
    // 前回の結果（保存した入力で同じ計算をもう一度回したもの）
    expect(resultHeading()!.textContent).toBe("前回の結果（12/20 17:30）");
    expect(screen.getByRole("heading", { name: "② ライブ調整" })).toBeTruthy();
    expect(button("答えを消して最初からやり直す")).toBeTruthy();

    const later = SAVED_AT + 60 * 60 * 1000;
    const now = vi.spyOn(Date, "now").mockReturnValue(later);
    startSimulation();
    now.mockRestore();
    expect(question()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull(); // 置き換える前に確認の窓を出さない
    expect(resultHeading()!.textContent).toBe("今回の結果（12/20 18:30）");
    expect(stored().at).toBe(later);
    expect(within(row("ポイント")).getByText("1,000,000").className).not.toContain("text-slate-500");
  });

  it("前回の結果は、同じ答えで初回から計算したときと同じ画像の行になる（保存した答えで計算し直している）", async () => {
    const answers = { useMySekai: true, talent: "250000", bonus: "150", lastPlayMode: "earn" as const, finalText: "120" };
    seed(answers);
    renderPage();
    const restored = await exportedRows();
    cleanup();
    localStorage.clear();
    renderPage();
    fillFirstInput({ ...SMALL, mysekai: true, talent: "250000" });
    startSimulation();
    chooseLastPlay({ mode: "earn", finalText: "120" });
    decideLastPlay();
    expect(await exportedRows()).toEqual(restored);
  });

  it("行を押すとその項目だけ直せ、決定で一覧に戻る。開始で直した答えの結果に置き換わる", () => {
    seed();
    renderPage();
    const d = openSheet("ポイント");
    type(within(d).getByLabelText("現在ポイント"), "1,001,000");
    expect(within(row("ポイント")).getByText("1,001,000").className).not.toContain("text-slate-500");
    decideSheet(d);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row("ポイント").textContent).toContain("1,001,000→1,003,456");
    // まだ計算していないので、出ているのは前回の結果
    expect(resultHeading()!.textContent).toMatch(/^前回の結果/);
    expect(stored().answers.current).toBe("1000000");

    startSimulation();
    expect(resultHeading()!.textContent).toMatch(/^今回の結果/);
    expect(stored().answers.current).toBe("1,001,000");
    // 計算のあとに答えを変えると、出ている結果は「前回」に戻る（今の答えの結果ではないため）
    const d2 = openSheet("イベントボーナス");
    type(within(d2).getByLabelText("イベントボーナス (%)"), "200");
    decideSheet(d2);
    expect(resultHeading()!.textContent).toMatch(/^前回の結果/);
  });

  it("ラストプレイの行は同じ質問の画面で直し、決定で一覧に戻る（計算は開始を押したとき）。戻るでは変えない", async () => {
    seed();
    renderPage();
    fireEvent.click(row("ラストプレイ"));
    expect(question()).toBeTruthy();
    chooseLastPlay({ mode: "earn", finalText: "5" });
    fireEvent.click(button("戻る"));
    expect(row("ラストプレイ").textContent).toContain("指定しない");

    fireEvent.click(row("ラストプレイ"));
    chooseLastPlay({ mode: "scoreZero" });
    fireEvent.click(button("曲を選択"));
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button").find((b) => b.textContent?.includes("メルト"))!);
    decideLastPlay();
    expect(question()).toBeNull();
    expect(row("ラストプレイ").textContent).toContain("スコア0でクリア");
    expect(stored().answers.lastPlayMode).toBe("none");
    // 出ている結果は計算した答えのまま（ラストプレイの曲の行も、選び直した曲に黙って替わらない）
    expect(resultHeading()!.textContent).toMatch(/^前回の結果/);
    const before = await exportedRows();
    expect(before.some((r: { label?: string }) => r.label?.includes("メルト"))).toBe(false);

    startSimulation();
    expect(stored().answers).toMatchObject({ lastPlayMode: "scoreZero", lastPlaySongId: "048" });
    const after = await exportedRows();
    expect(after[after.length - 1].label).toContain("メルト");
  });

  it("「やり直す」で答えと前回の結果を消し、初回の入力画面に戻る", () => {
    seed();
    renderPage();
    fireEvent.click(button("答えを消して最初からやり直す"));
    expect(stored()).toBeNull();
    expect(answerList()).toBeNull();
    expect(resultHeading()).toBeNull();
    expect((document.getElementById("pa-current") as HTMLInputElement).value).toBe("");
    // 再読み込みしても初回のまま
    cleanup();
    renderPage();
    expect(document.getElementById("pa-current")).toBeTruthy();
  });
});

describe("保存と復元", () => {
  it.each([
    ["JSON でない", "{"],
    ["バージョン違い", JSON.stringify({ v: 2, at: SAVED_AT, answers: ANSWERS })],
    ["型が違う", JSON.stringify({ v: 1, at: SAVED_AT, answers: { ...ANSWERS, useMySekai: "yes" } })],
    ["選択肢に無いラストプレイ", JSON.stringify({ v: 1, at: SAVED_AT, answers: { ...ANSWERS, lastPlayMode: "skip" } })],
    ["曲の番号の形が違う", JSON.stringify({ v: 1, at: SAVED_AT, answers: { ...ANSWERS, lastPlaySongId: "<x>" } })],
    ["欄が長すぎる", JSON.stringify({ v: 1, at: SAVED_AT, answers: { ...ANSWERS, bonus: "1".repeat(40) } })],
    ["今の検証に通らない（目標≦現在）", JSON.stringify({ v: 1, at: SAVED_AT, answers: { ...ANSWERS, target: "1" } })],
    ["時刻が無い", JSON.stringify({ v: 1, answers: ANSWERS })],
    ["時刻が日付で扱えないほど大きい", JSON.stringify({ v: 1, at: 1e20, answers: ANSWERS })],
  ])("壊れた・古い値（%s）は黙って無視して初回の扱い", (_, raw) => {
    localStorage.setItem(ANALYZER_STORAGE_KEY, raw);
    renderPage();
    expect(document.getElementById("pa-current")).toBeTruthy();
    expect((document.getElementById("pa-current") as HTMLInputElement).value).toBe("");
    expect(answerList()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("保存は答え（生の文字列と選択）と時刻だけ。計算の結果は保存しない", () => {
    renderPage();
    fillFirstInput({ ...SMALL, mysekai: true, talent: "300,000", boost: false, maxScore: "1200000" });
    startSimulation();
    chooseLastPlay({ mode: "earn", finalText: "120", anySong: true });
    decideLastPlay();
    const s = stored();
    expect(Object.keys(s).sort()).toEqual(["answers", "at", "v"]);
    expect(s.answers).toEqual({
      current: "1,000,000",
      target: "1,003,456",
      bonus: "150",
      useMySekai: true,
      talent: "300,000",
      boost: false,
      maxScore: "1200000",
      lastPlayMode: "earn",
      finalText: "120",
      lastPlaySongId: "074",
      lastPlayAnySong: true,
    });
    // 開き直すと同じ答えの一覧になる
    cleanup();
    renderPage();
    expect(row("マイセカイ").textContent).toContain("使う（300,000・ブーストなし）");
    expect(row("詳細").textContent).toContain("1,200,000");
    expect(row("ラストプレイ").textContent).toContain("希望Ptを稼ぐ（120 Pt）");
  });
});

describe("保存の書き込み", () => {
  it("読むときに捨てる形（長すぎる欄）は書かず、前の保存も残さない。結果は出る", () => {
    seed();
    renderPage();
    const d = openSheet("ポイント");
    // 後ろに字が付いていても計算は通る（parseInt）。読む側は 32 文字までなので、書かない
    type(within(d).getByLabelText("現在ポイント"), "1000000 くらい（イベント中盤の時点で、ランキングの画面から控えておいた値です）");
    decideSheet(d);
    startSimulation();
    expect(resultHeading()!.textContent).toMatch(/^今回の結果/);
    expect(stored()).toBeNull();
  });
});

describe("フォーカスの行き先（押したボタンが画面から消えるとき）", () => {
  it("開始で問いの見出し、戻るで開始ボタン、決定で結果の見出し、やり直すで現在ポイントの欄", () => {
    renderPage();
    fillFirstInput(SMALL);
    startSimulation();
    expect(document.activeElement).toBe(question());
    fireEvent.click(button("戻る"));
    expect(document.activeElement).toBe(button("シミュレーション開始"));
    startSimulation();
    chooseLastPlay({ mode: "scoreZero" });
    decideLastPlay();
    expect(document.activeElement).toBe(resultHeading());
    fireEvent.click(button("答えを消して最初からやり直す"));
    expect(document.activeElement).toBe(document.getElementById("pa-current"));
  });

  it("一覧のラストプレイの行から来たときは、決定でも戻るでもその行へ戻る", () => {
    seed();
    renderPage();
    fireEvent.click(row("ラストプレイ"));
    fireEvent.click(button("戻る"));
    expect(document.activeElement).toBe(row("ラストプレイ"));
    fireEvent.click(row("ラストプレイ"));
    chooseLastPlay({ mode: "none" });
    expect(document.activeElement).toBe(row("ラストプレイ"));
  });
});

describe("マイセカイと総合力", () => {
  it("総合力は「使う（β）」を選んだときだけ出る。使わないなら総合力なしで計算できる", () => {
    renderPage();
    const d = openSheet("マイセカイ");
    expect(within(d).queryByLabelText("総合力")).toBeNull();
    chooseMySekai(d, {});
    expect(within(d).getByLabelText("総合力")).toBeTruthy();
    expect((within(d).getByLabelText("ブースト（オレンジのゲージ）で採る（約5倍）") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(d).getByRole("radio", { name: "使わない" }));
    expect(within(d).queryByLabelText("総合力")).toBeNull();
    decideSheet(d);

    fillFirstInput(SMALL);
    startSimulation();
    chooseLastPlay({ mode: "none" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(resultHeading()).toBeTruthy();
    expect(stored().answers.talent).toBe("");
  });

  it("要約の行は選んだ内容を出す", () => {
    renderPage();
    const d = openSheet("マイセカイ");
    chooseMySekai(d, { talent: "350000" });
    decideSheet(d);
    expect(button("マイセカイ: 使う（総合力 350,000）")).toBeTruthy();
  });
});

describe("編成の値", () => {
  it("編成を登録してあれば、ボーナスは最初から入り、総合力はマイセカイの窓を開いた時点で入っている", () => {
    createProfile("イベ編成", { power: 333333, bonus: 210 });
    renderPage();
    expect((document.getElementById("pa-bonus") as HTMLInputElement).value).toBe("210");
    const d = openSheet("マイセカイ");
    chooseMySekai(d, {});
    expect((within(d).getByLabelText("総合力") as HTMLInputElement).value).toBe("333333");
  });

  it("前回の答えより編成の値を優先する", () => {
    seed({ bonus: "150", useMySekai: true, talent: "100000" });
    createProfile("イベ編成", { power: 333333, bonus: 210 });
    renderPage();
    expect(row("イベントボーナス").textContent).toContain("210%");
    expect(row("マイセカイ").textContent).toContain("使う（総合力 333,333）");
    // 前回の結果は前回の答え（ボーナス 150）のまま再現する
    expect(resultHeading()!.textContent).toMatch(/^前回の結果/);
  });
});

describe("i（補足）", () => {
  it("押したときだけ補足を出し、もう一度押すと閉じる。外を押しても、Escape でも閉じる", () => {
    renderPage();
    const info = button("目標ポイントの補足");
    const text = "下の桁だけ入力すると上の桁を自動補完（例: 311005 → 128,311,005）";
    expect(screen.queryByText(text)).toBeNull();
    fireEvent.click(info);
    expect(screen.getByText(text)).toBeTruthy();
    expect(info.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(info);
    expect(screen.queryByText(text)).toBeNull();

    fireEvent.click(info);
    fireEvent.pointerDown(document.getElementById("pa-current")!);
    expect(screen.queryByText(text)).toBeNull();

    fireEvent.click(info);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText(text)).toBeNull();
  });

  it("窓の中で i を開いて Escape を押すと、吹き出しだけが閉じて窓は開いたまま", () => {
    renderPage();
    const d = openSheet("詳細");
    fireEvent.click(within(d).getByRole("button", { name: "スコア上限の補足" }));
    const text = "調整・ラストプレイで狙えるスコアの上限。空欄で既定値（内部上限 3,000,000）";
    expect(screen.getByText(text)).toBeTruthy();
    fireEvent.keyDown(within(d).getByLabelText("スコア上限（詳細設定）"), { key: "Escape" });
    expect(screen.queryByText(text)).toBeNull();
    expect(screen.getByRole("dialog", { name: "詳細" })).toBeTruthy();
    fireEvent.keyDown(within(d).getByLabelText("スコア上限（詳細設定）"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("画面に補足を直置きしない（文は i の中だけ）", () => {
    renderPage();
    const body = document.body.textContent ?? "";
    expect(body).not.toContain("下の桁だけ入力すると");
    expect(body).not.toContain("編成を登録してあれば");
    expect(body).not.toContain("総合力はこの計算にだけ使います");
    fireEvent.click(button("マイセカイの補足"));
    expect(screen.getByText("マイセカイの採取でポイントを稼ぐ分を計算に入れます。総合力はこの計算にだけ使います")).toBeTruthy();
    // 行の i を押しても窓は開かない
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("質問の画面の i: 見出しと「スコア0でクリア」", () => {
    renderPage();
    fillFirstInput(SMALL);
    startSimulation();
    expect(document.body.textContent).not.toContain("最後の1本を叩かず");
    fireEvent.click(button("スコア0でクリアの補足"));
    expect(screen.getByText("最後の1本を叩かずスコア0で終える締め方です。獲得Ptは計算時に自動算出されます")).toBeTruthy();
    // i を押してもカードは選ばれない
    expect(button("スコア0でクリア").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button("ラストプレイの補足"));
    expect(screen.getByText("最後の1本をどう終えるか。未選択曲はエビ（基礎点100）を自動割当します")).toBeTruthy();
  });
});
