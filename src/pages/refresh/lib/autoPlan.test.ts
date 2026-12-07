import { describe, expect, it } from "vitest";
import {
  type AutoBlock,
  type AutoRuntime,
  gameDayIndex,
  planAuto,
  playsFittingIn,
} from "./autoPlan";

/** 初音天地開闢神話（182.4秒）＋オートのロス42.6秒 = 225秒。 */
const CYCLE = 225;

const rt = (over: Partial<AutoRuntime> = {}): AutoRuntime => ({
  cycleSec: CYCLE,
  ptPerPlay: 69_125,
  taki: 10,
  dailyCap: 99,
  usedToday: 0,
  startMinuteOfDay: 10 * 60,
  ...over,
});

const rest = (index: number, startMinute: number, restMinutes: number, requested: number | null): AutoBlock => ({
  index,
  startMinute,
  restMinutes,
  requested,
});

describe("gameDayIndex — 4:00区切り", () => {
  it("4:00 で日が変わる（深夜は前日の扱い）", () => {
    expect(gameDayIndex(4 * 60)).toBe(0);
    expect(gameDayIndex(4 * 60 - 1)).toBe(-1);
    expect(gameDayIndex(23 * 60)).toBe(0);
    // 26:00・28:00（＝翌 02:00・04:00）。26時はまだ同じクォータ日、28時から翌日。
    expect(gameDayIndex(26 * 60)).toBe(0);
    expect(gameDayIndex(28 * 60)).toBe(1);
  });
});

describe("playsFittingIn — 休憩の尺", () => {
  it("回しきれない最後の1回は数えない", () => {
    expect(playsFittingIn(60, CYCLE)).toBe(16); // 3600/225 = 16.0
    expect(playsFittingIn(59, CYCLE)).toBe(15);
    expect(playsFittingIn(0, CYCLE)).toBe(0);
    expect(playsFittingIn(60, 0)).toBe(0);
  });
});

describe("planAuto — 弾く3つ", () => {
  it("休憩より長いオートは休憩の尺で切る", () => {
    const r = planAuto([rest(0, 0, 60, 30)], rt());
    expect(r.blocks[0].plays).toBe(16);
    expect(r.blocks[0].droppedByTime).toBe(14);
    expect(r.blocks[0].droppedByCap).toBe(0);
  });

  it("回数を指定しなければ休憩の尺いっぱいまで回す", () => {
    const r = planAuto([rest(0, 0, 60, null)], rt());
    expect(r.blocks[0].plays).toBe(16);
    expect(r.blocks[0].droppedByTime).toBe(0);
  });

  it("パス無し（1日10回）は10回で止まる", () => {
    const r = planAuto([rest(0, 0, 300, null)], rt({ dailyCap: 10 }));
    expect(r.blocks[0].plays).toBe(10);
    expect(r.blocks[0].droppedByCap).toBeGreaterThan(0);
    expect(r.totalPoints).toBe(10 * 69_125);
    expect(r.totalLb).toBe(100);
  });

  it("今日すでに回したぶんは残り回数から引く", () => {
    const r = planAuto([rest(0, 0, 600, null)], rt({ usedToday: 90 }));
    expect(r.blocks[0].plays).toBe(9);
    expect(r.byDay[0]).toEqual({ day: 0, plays: 9, cap: 9 });
  });

  it("複数の休憩でも1日ぶんのクォータを共有する", () => {
    const r = planAuto(
      [rest(0, 0, 60, null), rest(1, 120, 60, null)],
      rt({ dailyCap: 20 }),
    );
    expect(r.blocks[0].plays).toBe(16);
    expect(r.blocks[1].plays).toBe(4); // 残り4回
    expect(r.totalPlays).toBe(20);
  });
});

describe("planAuto — 4:00 の罠", () => {
  /**
   * 03:00 から5時間の休憩でオートを回し続けると、4:00 で日が変わる。
   * 前日ぶんの余りは消え、4:00 以降は翌日のクォータを食う（spec §6）。
   * ★ ここは上限 99（回数が残ったまま 4:00 を越える）で確かめる。上限 10 で試すと、
   *   4:00 より前に回数を使い切ってオートが止まるので罠まで届かない（下の「上限で止まる」）。
   */
  it("4:00 をまたぐと、そこから翌日ぶんのクォータを食う", () => {
    const r = planAuto([rest(0, 0, 300, 40)], rt({ dailyCap: 99, startMinuteOfDay: 3 * 60 }));
    const b = r.blocks[0];
    expect(b.crossesReset).toBe(true);
    expect(b.plays).toBe(40);
    // 03:00〜04:00 の 60 分に 16 回（3600/225）。17 回目からが翌日ぶん。
    expect(b.playsOnNextDay).toBe(24);
    expect(b.droppedByCap).toBe(0);
    expect(r.byDay).toEqual([
      { day: -1, plays: 16, cap: 99 },
      { day: 0, plays: 24, cap: 99 },
    ]);
  });

  /**
   * ★ 2026-12-07 に直した（外部の監査 D-C4）。
   *   以前ここは「前日10 + 当日10 = 20回」を期待値にしていた。だが実機のオートは
   *   **回数の上限に当たった時点で止まる**（spec §4、2026-08-12 Nori 実機確認）。
   *   止まったオートが 4:00 を過ぎて勝手に動き出すことは無いので、その休憩の残りは
   *   回数に入れず droppedByCap に入れる。旧コードは 4:00 以降の 10 回を数えていて、
   *   休憩の Pt を水増ししていた（パス無しの休憩で +10 回ぶん）。
   */
  it("上限で止まったオートは、4:00 を過ぎても再開しない（その休憩の残りは数えない）", () => {
    const r = planAuto([rest(0, 0, 300, 40)], rt({ dailyCap: 10, startMinuteOfDay: 3 * 60 }));
    const b = r.blocks[0];
    expect(b.plays).toBe(10);
    expect(b.playsOnNextDay).toBe(0);
    expect(b.droppedByCap).toBe(30);
    // 休憩そのものは 4:00 をまたぐ（後で「4:00 以降にかけ直せば」を出すための材料として残す）
    expect(b.crossesReset).toBe(true);
    // 「この休憩に入るオート」= plays + droppedByCap は休憩の尺で切った回数のまま
    expect(b.plays + b.droppedByCap).toBe(40);
    expect(r.byDay).toEqual([{ day: -1, plays: 10, cap: 10 }]);
    expect(r.totalPoints).toBe(10 * 69_125);
    // 4:00 以降（17 回目から 40 回目の 24 回ぶん）にかけ直せば、翌日の上限 10 回まで回せる。
    // 見込みなので回数・合計には入れない
    expect(b.resumableAfterReset).toBe(10);
  });

  it("かけ直しの見込みは、4:00 以降に休憩の尺が残る回数で頭打ちになる", () => {
    // 03:00 から 70 分（18 回ぶん）。上限 10 で 03:37 に止まり、4:00 以降に入るのは 17・18 回目の 2 回だけ
    const r = planAuto([rest(0, 0, 70, null)], rt({ dailyCap: 10, startMinuteOfDay: 3 * 60 }));
    expect(r.blocks[0].droppedByCap).toBe(8);
    expect(r.blocks[0].resumableAfterReset).toBe(2);
  });

  it("上限で止まっても、休憩が 4:00 をまたがなければ見込みは 0", () => {
    const r = planAuto([rest(0, 0, 300, null)], rt({ dailyCap: 10 }));
    expect(r.blocks[0].droppedByCap).toBeGreaterThan(0);
    expect(r.blocks[0].resumableAfterReset).toBe(0);
  });

  // ★ 見込みは純増にする。後ろの休憩が同じ日に回す回数は、かけ直すと減るので引く。
  it("4:00 以降に始まる別の休憩が翌日の回数を使い切るなら、見込みは 0", () => {
    const r = planAuto(
      [rest(0, 0, 120, null), rest(1, 120, 60, null)],
      rt({ dailyCap: 10, startMinuteOfDay: 3 * 60 }),
    );
    expect(r.blocks[0].droppedByCap).toBeGreaterThan(0);
    expect(r.blocks[0].resumableAfterReset).toBe(0);
  });

  it("後ろの休憩が翌日の回数を 4 回だけ使うなら、見込みは残りの 6 回", () => {
    const r = planAuto(
      [rest(0, 0, 120, null), rest(1, 120, 60, 4)],
      rt({ dailyCap: 10, startMinuteOfDay: 3 * 60 }),
    );
    expect(r.blocks[1].plays).toBe(4);
    expect(r.blocks[0].resumableAfterReset).toBe(6);
  });

  it("止まっていなければ見込みは 0", () => {
    const r = planAuto([rest(0, 0, 300, 40)], rt({ dailyCap: 99, startMinuteOfDay: 3 * 60 }));
    expect(r.blocks[0].droppedByCap).toBe(0);
    expect(r.blocks[0].resumableAfterReset).toBe(0);
  });

  it("監査の例: 03:00 から 3 時間・上限99で消化済み94なら 5 回で止まる（45 回ではない）", () => {
    const r = planAuto(
      [rest(0, 0, 180, null)],
      rt({ cycleSec: 180, dailyCap: 99, usedToday: 94, startMinuteOfDay: 3 * 60 }),
    );
    const b = r.blocks[0];
    expect(b.plays).toBe(5);
    expect(b.droppedByCap).toBe(55);
    expect(b.playsOnNextDay).toBe(0);
  });

  it("止まったのは同じ休憩の中だけ。4:00 以降に始まる別の休憩は翌日の回数で回る", () => {
    const r = planAuto(
      [rest(0, 0, 120, null), rest(1, 120, 60, null)],
      rt({ dailyCap: 10, startMinuteOfDay: 3 * 60 }),
    );
    expect(r.blocks[0].plays).toBe(10);
    expect(r.blocks[0].playsOnNextDay).toBe(0);
    expect(r.blocks[1].plays).toBe(10);
    expect(r.byDay).toEqual([
      { day: -1, plays: 10, cap: 10 },
      { day: 0, plays: 10, cap: 10 },
    ]);
  });

  it("4:00 前に終われば罠は発火しない", () => {
    const r = planAuto([rest(0, 0, 50, null)], rt({ dailyCap: 99, startMinuteOfDay: 3 * 60 }));
    expect(r.blocks[0].crossesReset).toBe(false);
    expect(r.blocks[0].playsOnNextDay).toBe(0);
  });

  it("99回は約6.2時間かかる（＝1日の窓に収まるかの目安）", () => {
    const hours = (99 * CYCLE) / 3600;
    expect(hours).toBeCloseTo(6.19, 2);
    const r = planAuto([rest(0, 0, 6 * 60, null)], rt({ startMinuteOfDay: 10 * 60 }));
    expect(r.blocks[0].plays).toBe(96); // 6時間では99回に届かない
  });
});
