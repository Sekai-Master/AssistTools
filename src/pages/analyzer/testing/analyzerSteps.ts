/**
 * テスト用: アナライザーの入力画面の手順（2026-12-20 の入力画面 V5 に合わせた 1 か所）。
 *
 * 入力画面は「数字 3 つ → やり方の設定（窓）→ シミュレーション開始 → ラストプレイの質問 → 計算」の順。
 * 結果を確かめるテストは、ここを通して旧「計算する」と同じ所まで進める（手順を各テストに散らさない）。
 */
import { fireEvent, screen, within } from "@testing-library/react";

const type = (el: HTMLElement, v: string) => fireEvent.change(el, { target: { value: v } });
const byId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} が無い`);
  return el;
};

export interface FirstInput {
  current: string;
  target: string;
  bonus: string;
  /** マイセカイを使う。総合力とブーストは使うときだけ入れられる */
  mysekai?: boolean;
  talent?: string;
  /** false でブーストを外す（既定はオン） */
  boost?: boolean;
  maxScore?: string;
}

/** 窓（やり方の設定・一覧の行）を開く。name は行の名前（「マイセカイ」「詳細」など） */
export function openSheet(name: string): HTMLElement {
  // 行の i（「マイセカイの補足」）も名前が同じ語で始まるので外す
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}(?!の補足)`) }));
  return screen.getByRole("dialog", { name });
}

/** 開いている窓を「決定」で閉じる。 */
export function decideSheet(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "決定" }));
}

/** マイセカイの窓で「使う（β）」を選び、総合力・ブーストを入れる（閉じない）。 */
export function chooseMySekai(dialog: HTMLElement, { talent, boost }: { talent?: string; boost?: boolean }) {
  fireEvent.click(within(dialog).getByRole("radio", { name: "使う（β）" }));
  if (talent !== undefined) type(within(dialog).getByLabelText("総合力"), talent);
  if (boost === false) fireEvent.click(within(dialog).getByLabelText("ブースト（オレンジのゲージ）で採る（約5倍）"));
}

/** 初回の入力画面に数字を入れ、やり方の設定を窓で選ぶ。 */
export function fillFirstInput(i: FirstInput) {
  type(byId("pa-current"), i.current);
  type(byId("pa-target"), i.target);
  type(byId("pa-bonus"), i.bonus);
  if (i.mysekai) {
    const d = openSheet("マイセカイ");
    chooseMySekai(d, { talent: i.talent, boost: i.boost });
    decideSheet(d);
  }
  if (i.maxScore) {
    const d = openSheet("詳細");
    type(within(d).getByLabelText("スコア上限（詳細設定）"), i.maxScore);
    decideSheet(d);
  }
}

export function startSimulation() {
  fireEvent.click(screen.getByRole("button", { name: "シミュレーション開始" }));
}

export interface LastPlayInput {
  mode: "none" | "earn" | "scoreZero";
  finalText?: string;
  anySong?: boolean;
}

/** ラストプレイの質問で選ぶ（「決定」はまだ押さない）。指定しないは押した時点で確定する。 */
export function chooseLastPlay(lp: LastPlayInput) {
  if (lp.mode === "none") {
    fireEvent.click(screen.getByRole("button", { name: "指定しない" }));
    return;
  }
  if (lp.mode === "earn") {
    fireEvent.click(screen.getByRole("button", { name: "希望Ptを稼ぐ" }));
    type(byId("pa-final"), lp.finalText ?? "");
    if (lp.anySong) fireEvent.click(screen.getByRole("button", { name: "曲は問わない" }));
    return;
  }
  fireEvent.click(screen.getByRole("button", { name: "スコア0でクリア" }));
}

/** 質問の「決定」を押す（初回はここで計算する）。 */
export function decideLastPlay() {
  fireEvent.click(screen.getByRole("button", { name: "決定" }));
}

/** 初回の入力から計算まで（旧「計算する」を押した所まで）。 */
export function calcFromFirstInput(i: FirstInput, lp: LastPlayInput = { mode: "none" }) {
  fillFirstInput(i);
  startSimulation();
  chooseLastPlay(lp);
  if (lp.mode !== "none") decideLastPlay();
}
