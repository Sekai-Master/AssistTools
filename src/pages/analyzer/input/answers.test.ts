/**
 * 入力画面の答えの保存・検証・要約（2026-12-20、入力画面 V5）。
 */
import { describe, expect, it } from "vitest";
import { STORED_ITEM_BY_KEY, BROKEN } from "../../settings/lib/storedItems";
import { ANALYZER_STORAGE_KEY, parseSavedRun, summarizeSavedRun, type AnalyzerAnswers } from "./answerStorage";
import { answersError, lastPlaySummary, mySekaiSummary, sameAnswers } from "./answers";

const A: AnalyzerAnswers = {
  current: "1,000,000",
  target: "1,003,456",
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
const AT = new Date(2026, 11, 20, 17, 30).getTime();

describe("保存の読み書き", () => {
  it("台帳に登録してあり、設定画面の要約は計算した時刻。読めなければ「読み取れません」", () => {
    const item = STORED_ITEM_BY_KEY.get(ANALYZER_STORAGE_KEY);
    expect(item).toBeTruthy();
    expect(item!.summarize(JSON.stringify({ v: 1, at: AT, answers: A }))).toBe("12/20 17:30 に計算した入力");
    expect(item!.summarize("{")).toBe(BROKEN);
    expect(summarizeSavedRun(JSON.stringify({ v: 1, at: AT, answers: { ...A, boost: 1 } }), "x")).toBe("x");
  });

  it("形が合うものだけ読む（数字の欄は文字列のまま）", () => {
    expect(parseSavedRun(JSON.stringify({ v: 1, at: AT, answers: A }))).toEqual({ at: AT, answers: A });
    expect(parseSavedRun(null)).toBeNull();
    expect(parseSavedRun(JSON.stringify([1]))).toBeNull();
    expect(parseSavedRun(JSON.stringify({ v: 1, at: -1, answers: A }))).toBeNull();
    expect(parseSavedRun(JSON.stringify({ v: 1, at: AT, answers: { ...A, current: 1000000 } }))).toBeNull();
  });
});

describe("検証（計算するボタンと同じ文言・同じ条件）", () => {
  it("開始の時点では希望Pt を見ず、質問の決定では見る", () => {
    const earn = { ...A, lastPlayMode: "earn" as const, finalText: "" };
    expect(answersError(earn, { lastPlay: false })).toBeNull();
    expect(answersError(earn)).toBe("ラストプレイの希望ポイントを入力してください。");
    expect(answersError({ ...earn, finalText: "9999" })).toBe("最終獲得希望ポイントが差分を超えています。");
    expect(answersError({ ...A, target: "1,000,000" })).toBe("目標ポイントは現在ポイントより大きくしてください。");
    expect(answersError({ ...A, bonus: "-1" })).toBe("イベントボーナスは0〜1000%で入力してください。");
    expect(answersError({ ...A, talent: "-5" })).toBe("総合力は0以上で入力してください。");
    // マイセカイを使わないなら総合力は空でよい（空は 0 として読む）
    expect(answersError({ ...A, talent: "" })).toBeNull();
  });
});

describe("要約と比較", () => {
  it("マイセカイ・ラストプレイの要約", () => {
    expect(mySekaiSummary(A)).toBe("使わない");
    expect(mySekaiSummary({ ...A, useMySekai: true, talent: "350000" })).toBe("使う（総合力 350,000）");
    expect(mySekaiSummary({ ...A, useMySekai: true, talent: "", boost: false })).toBe("使う（未入力・ブーストなし）");
    expect(lastPlaySummary({ ...A, lastPlayMode: "earn", finalText: "1005" })).toBe("希望Ptを稼ぐ（1,005 Pt）");
  });

  it("書き方の違いと、計算に使われない欄の違いは同じとみなす", () => {
    expect(sameAnswers(A, { ...A, current: "1000000" })).toBe(true);
    expect(sameAnswers(A, { ...A, talent: "300000" })).toBe(true); // マイセカイを使わない
    expect(sameAnswers(A, { ...A, finalText: "50", lastPlaySongId: "048" })).toBe(true); // 指定しない
    expect(sameAnswers(A, { ...A, bonus: "151" })).toBe(false);
    expect(sameAnswers({ ...A, useMySekai: true }, { ...A, useMySekai: true, talent: "1" })).toBe(false);
    expect(sameAnswers({ ...A, lastPlayMode: "scoreZero" }, { ...A, lastPlayMode: "scoreZero", lastPlaySongId: "048" })).toBe(false);
  });
});
