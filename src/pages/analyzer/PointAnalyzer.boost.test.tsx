/**
 * @vitest-environment jsdom
 *
 * マイセカイの「ブースト」設定の既定と説明文（v1.37.0、Nori の指示 12/20）。
 *
 * ★ 縛ること
 *   - マイセカイを使うと、ブーストのスイッチは最初から ON（オレンジのゲージ・約5倍）
 *   - ON のときの説明は「ブースト前提」と、マイセカイパスがない人への助言（回復してブーストにしてから採る）
 *   - OFF にすると「通常（青のゲージ）前提」の説明になり、助言は消え、単価は 1/5 になる
 * ★ 2026-12-20（入力画面 V5）: マイセカイは窓で選び、説明はブーストの横の i の中へ移った。手順だけ合わせた。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("./useAnalyzerMusics", () => ({
  useAnalyzerMusics: () => ({
    musics: [
      { id: "074", title: "独りんぼエンヴィー", basePoint: 100, basePointSource: "verified", musicTime: 74.8, jacketLink: "e.webp" },
    ],
    aliases: [],
    loading: false,
    error: null,
  }),
}));

import PointAnalyzer from "./PointAnalyzer";
import { resetProfilesForTest } from "../../lib/profiles";
import { chooseMySekai, openSheet } from "./testing/analyzerSteps";

afterEach(cleanup);
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
  localStorage.clear();
  resetProfilesForTest();
});

function renderAndOpenMySekai() {
  render(
    <MemoryRouter>
      <PointAnalyzer />
    </MemoryRouter>
  );
  chooseMySekai(openSheet("マイセカイ"), {});
}

/** ブーストの説明（i の中）を開く。 */
function openBoostInfo() {
  const b = screen.getByRole("button", { name: "ブーストの補足" });
  if (b.getAttribute("aria-expanded") !== "true") fireEvent.click(b);
}

function unitText(): number {
  const el = screen.getByText(/Pt\/個/);
  return Number((el.textContent ?? "").replace(/[^0-9]/g, ""));
}

describe("マイセカイのブースト設定", () => {
  it("マイセカイを使うと、ブーストのスイッチは最初から ON で、ブースト前提の説明と助言が出る", () => {
    renderAndOpenMySekai();
    const sw = screen.getByLabelText("ブースト（オレンジのゲージ）で採る（約5倍）") as HTMLInputElement;
    expect(sw.checked).toBe(true);
    openBoostInfo();
    expect(screen.getByText(/ブースト（オレンジのゲージ）で採る前提で計算します/)).toBeTruthy();
    expect(screen.getByText(/マイセカイパスがない場合は、ライブボーナスなどでスタミナを回復してブーストにしてから採取してください/)).toBeTruthy();
  });

  it("OFF にすると通常（青のゲージ）前提の説明になり、助言は消え、単価は 5 分の 1 になる", () => {
    renderAndOpenMySekai();
    fireEvent.change(screen.getByLabelText("総合力"), { target: { value: "300000" } });
    fireEvent.change(screen.getByLabelText("イベントボーナス (%)"), { target: { value: "200" } });
    const boosted = unitText();
    expect(boosted).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText("ブースト（オレンジのゲージ）で採る（約5倍）"));
    openBoostInfo();
    expect(screen.getByText(/通常（青のゲージ）で採る前提で計算します/)).toBeTruthy();
    expect(screen.queryByText(/マイセカイパスがない場合は、ライブボーナスなどで/)).toBeNull();
    expect(unitText() * 5).toBe(boosted);
  });
});
