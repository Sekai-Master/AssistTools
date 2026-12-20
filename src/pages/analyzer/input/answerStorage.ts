/**
 * ポイント調整アナライザーの「前回の答え」をこの端末に残す（2026-12-20、入力画面 V5）。
 *
 * 1 件は { v: 1, at: 計算した時刻（ミリ秒）, answers: 入力欄の生の文字列と選択 }。
 * 書くのは計算が通ったときだけ（入力を変えただけでは書かない）。2 回目以降は、ここから
 * 答えの一覧を作り、楽曲データの読み込み後に同じ計算をもう一度回して「前回の結果」を出す
 * （結果そのものは保存しない。データの更新もそのまま反映され、保存が小さい）。
 *
 * ★ サーバーには送らない。中身はゲーム内の数字と選択と公開曲の番号だけ（秘密・個人情報なし）。
 * ★ 保存キーを足したので src/pages/settings/lib/storedItems.ts の台帳にも登録してある
 *   （設定画面の一覧・削除・書き出しと、プライバシーポリシーの表に出る）。
 * ★ 設定画面の最初の読み込みに入るので、計算本体（calculator など）を import しない（型だけ）。
 * ★ 読めない・形の違う値は黙って捨てる（初回の扱いに戻る）。中身の検証（目標＞現在など）は
 *   計算と同じ関数で読み手が行う（answers.ts の answersError）。
 */
import type { LastPlayMode } from "../lib/lastPlay";

export const ANALYZER_STORAGE_KEY = "sekaimaster:analyzer:v1";

/** 入力画面の答え。数字は入力欄の生の文字列のまま持つ（読み方は計算と同じ parseAmount に任せる）。 */
export interface AnalyzerAnswers {
  current: string;
  target: string;
  /** イベントボーナス（%）。 */
  bonus: string;
  useMySekai: boolean;
  /** 総合力。マイセカイの単価の計算にだけ使う。 */
  talent: string;
  /** ブースト（オレンジのゲージ）で採る。計算側の名前は hasWorldPass（保存済みの値との互換で据え置き）。 */
  boost: boolean;
  /** スコア上限（詳細）。空欄で既定。 */
  maxScore: string;
  lastPlayMode: LastPlayMode;
  /** 希望Pt（希望Ptを稼ぐのときだけ使う）。 */
  finalText: string;
  lastPlaySongId: string;
  /** 希望Ptを稼ぐで「曲は問わない」。 */
  lastPlayAnySong: boolean;
}

export interface SavedRun {
  /** 計算した時刻（ミリ秒）。 */
  at: number;
  answers: AnalyzerAnswers;
}

/** ラストプレイの選択肢（LastPlayMode が増えたら、ここで型の誤りになる）。 */
const MODES: Record<LastPlayMode, true> = { none: true, earn: true, scoreZero: true };
const isLastPlayMode = (v: unknown): v is LastPlayMode => typeof v === "string" && Object.hasOwn(MODES, v);
/** Date で扱える時刻の上限（これより大きいと日付が NaN になる）。 */
const MAX_TIME = 8.64e15;
/** 楽曲データの id（"074" など）。 */
const SONG_ID = /^\d{1,4}$/;
/** 入力欄の文字列の上限。数字の欄なので、これより長いものは壊れた値とみなす。 */
const MAX_TEXT = 32;

const text = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_TEXT;

function parseAnswers(v: unknown): AnalyzerAnswers | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const a = v as Record<string, unknown>;
  const { current, target, bonus, talent, maxScore, finalText } = a;
  if (!text(current) || !text(target) || !text(bonus) || !text(talent) || !text(maxScore) || !text(finalText)) {
    return null;
  }
  if (typeof a.useMySekai !== "boolean" || typeof a.boost !== "boolean" || typeof a.lastPlayAnySong !== "boolean") {
    return null;
  }
  const lastPlayMode = a.lastPlayMode;
  if (!isLastPlayMode(lastPlayMode)) return null;
  if (typeof a.lastPlaySongId !== "string" || !SONG_ID.test(a.lastPlaySongId)) return null;
  return {
    current,
    target,
    bonus,
    useMySekai: a.useMySekai,
    talent,
    boost: a.boost,
    maxScore,
    lastPlayMode,
    finalText,
    lastPlaySongId: a.lastPlaySongId,
    lastPlayAnySong: a.lastPlayAnySong,
  };
}

/** 保存の文字列を読む。形が合わなければ null（バージョン違いも null）。 */
export function parseSavedRun(raw: string | null): SavedRun | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const r = parsed as Record<string, unknown>;
    if (r.v !== 1 || typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0 || r.at > MAX_TIME) return null;
    const answers = parseAnswers(r.answers);
    return answers ? { at: r.at, answers } : null;
  } catch {
    return null;
  }
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function readSavedRun(): SavedRun | null {
  try {
    return parseSavedRun(storage()?.getItem(ANALYZER_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

export function writeSavedRun(run: SavedRun): void {
  const raw = JSON.stringify({ v: 1, at: run.at, answers: run.answers });
  // 読むときに捨てる形（長すぎる欄など）は書かない。古い答えも残さない（いま計算した答えと食い違うため）
  if (!parseSavedRun(raw)) {
    clearSavedRun();
    return;
  }
  try {
    storage()?.setItem(ANALYZER_STORAGE_KEY, raw);
  } catch {
    // 容量超過・プライベートモードは無視（保存は best-effort）。
  }
}

export function clearSavedRun(): void {
  try {
    storage()?.removeItem(ANALYZER_STORAGE_KEY);
  } catch {
    /* noop */
  }
}

/** 計算した時刻の表示（例「12/20 17:30」）。この端末の時刻帯で出す。 */
export function formatRunAt(at: number): string {
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

/** 設定画面の一覧の要約。読めなければ broken（消す導線は出す）。 */
export function summarizeSavedRun(raw: string, broken: string): string | null {
  const run = parseSavedRun(raw);
  return run ? `${formatRunAt(run.at)} に計算した入力` : broken;
}
