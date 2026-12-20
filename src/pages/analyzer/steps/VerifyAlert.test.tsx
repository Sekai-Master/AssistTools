/**
 * @vitest-environment jsdom
 *
 * VerifyAlert の 2 行目（2026-12-20）。
 *
 * ★ 縛ること
 *   - 案内が出たら案内の文、探している間は 2 行目を出さない
 *   - 案内が無いとき（スコア0でクリアなど hook が探さない・案内が null）は前の文。曲は問わないは「楽曲を見直して」と書かない
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { VerifyAlert } from "./VerifyAlert";
import { ENVY_ID, type MusicData } from "../lib/calculator";
import { planWithLastPlay } from "../lib/lastPlay";

afterEach(cleanup);

const MUSICS: MusicData[] = [{ id: ENVY_ID, basePoint: 100 }];
// 1022 Pt・エビ・ボーナス 250%: Step② は組めて、ラストプレイだけ組めない
const RESULT = planWithLastPlay(
  {
    currentPt: 1_000_000,
    targetPt: 1_031_022,
    talent: 0,
    bonus: 250,
    hasWorldPass: false,
    lastPlaySongId: ENVY_ID,
    musicsList: MUSICS,
    options: { useMySekai: false, integrated: { step2ABase: 100 } },
  },
  "earn",
  "1022"
).result;

const detail = () => screen.getByRole("alert").querySelectorAll("p")[1]?.textContent ?? null;

describe("VerifyAlert の 2 行目", () => {
  it("案内が出たら案内の文", () => {
    render(
      <VerifyAlert
        result={RESULT}
        anySong={false}
        finalRunHint={{ status: "done", hint: { kind: "either", bonus: 559.5, maxScore: null } }}
      />
    );
    expect(detail()).toBe("ラストプレイの 1,022 Pt は、ボーナス 559.5% 以上にすると組めます。");
  });

  it("探している間は 2 行目を出さない", () => {
    render(<VerifyAlert result={RESULT} anySong={false} finalRunHint={{ status: "searching" }} />);
    expect(detail()).toBeNull();
  });

  it("案内が無いときは前の文（曲を指定は「楽曲を見直して」、曲は問わないは書かない）", () => {
    render(<VerifyAlert result={RESULT} anySong={false} finalRunHint={null} />);
    expect(detail()).toContain("希望ポイントか楽曲を見直して");
    cleanup();
    render(<VerifyAlert result={RESULT} anySong={true} finalRunHint={{ status: "done", hint: null }} />);
    expect(detail()).toContain("どの基礎点の曲でも");
    expect(detail()).not.toContain("楽曲");
  });
});
