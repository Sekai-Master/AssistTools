import type { ModeAChoice } from "../../lib/modeAChoices";
import type { MultiLivePlan, MultiLiveUnit } from "../../lib/multiLiveAdjust";
import { planDurationSec, type TimeForBase } from "../../lib/planDuration";
import { scoreBandBadge } from "../../lib/scoreBandBadge";
import type { SuggestMusic } from "./types";

/**
 * Step② の「次にやること」と「ほかのやり方」に出す中身を、プランから組み立てる純関数。
 *
 * 探索・並べ方・選び方には触らない。PlanExportPanel（画像）と同じプランを受け取り、
 * 画面に出す言葉へ写すだけ。1 枚の結果と候補の行が同じ写し方を使うので、食い違わない。
 */

/** 叩き方。scoreBandBadge の「狙い撃ち」「放置」を画面の言葉に写す（lib の値は変えない）。 */
export type PlayMethod = "stop" | "idle";

export const METHOD_LABEL: Record<PlayMethod, string> = {
  stop: "範囲に入ったら手を止める",
  // 「放置」は minScore が 0 の帯（0〜SCORE_STEP-1）だけ。叩かなければスコア 0 で帯に入る。
  idle: "叩かずクリア",
};

export interface SongView {
  title: string;
  /** 演奏秒数（四捨五入）。不明なら undefined。 */
  sec?: number;
}

export interface PlayView {
  /** 「1回目」「1〜5回目」。全体で 1 回なら undefined。 */
  ord?: string;
  /** 回ごとに曲が違うときだけ入る（全部同じ曲なら PlanView.song に出す）。 */
  song?: SongView;
  /** 組み替える先のボーナス（%）。今の編成のままなら undefined。 */
  bonus?: number;
  liveBonus: number;
  minScore: number;
  maxScore: number;
  method: PlayMethod;
}

export interface PlanView {
  /** 全部の回が同じ曲のときだけ入る。 */
  song?: SongView;
  plays: PlayView[];
  liveCount: number;
  /** 所要秒。曲の秒数が 1 つでも不明なら undefined。 */
  durationSec?: number;
  lbCost: number;
}

type PlanLike = Pick<MultiLivePlan, "units" | "liveCount" | "lbCost">;
export type SongForBase = (basePoint: number) => SuggestMusic | undefined;

export function methodOf(unit: Pick<MultiLiveUnit, "minScore">): PlayMethod {
  return scoreBandBadge(unit) === "放置" ? "idle" : "stop";
}

/** 今のボーナスと同じ値（multiA が生の値で持つことがある）も「今の編成のまま」として扱う。 */
function targetBonusOf(unit: MultiLiveUnit, currentBonus: number): number | undefined {
  return unit.bonus === undefined || unit.bonus === currentBonus ? undefined : unit.bonus;
}

export function bonusLabel(bonus: number | undefined): string {
  return bonus === undefined ? "今の編成のまま" : `ボーナス ${bonus}% に組み替え`;
}

/** 基礎点 → 曲の秒数（不明・0 以下は undefined）。所要の計算に使う。 */
export function timeForSongs(songFor: SongForBase): TimeForBase {
  return (b) => {
    const t = songFor(b)?.musicTime;
    return t !== undefined && t > 0 ? t : undefined;
  };
}

function songViewOf(music: SuggestMusic | undefined, basePoint: number): SongView {
  if (!music) return { title: `基礎点 ${basePoint} の曲` };
  return { title: music.title, sec: music.musicTime > 0 ? Math.round(music.musicTime) : undefined };
}

function ordLabel(start: number, count: number): string {
  return count <= 1 ? `${start}回目` : `${start}〜${start + count - 1}回目`;
}

export function buildPlanView(plan: PlanLike, songFor: SongForBase, currentBonus: number): PlanView {
  const songs = plan.units.map((u) => songViewOf(songFor(u.basePoint), u.basePoint));
  const oneSong = songs.every((s) => s.title === songs[0]?.title);
  const numbered = plan.liveCount > 1;
  let next = 1;
  const plays = plan.units.map((u, i): PlayView => {
    const ord = numbered ? ordLabel(next, u.count) : undefined;
    next += u.count;
    return {
      ord,
      song: oneSong ? undefined : songs[i],
      bonus: targetBonusOf(u, currentBonus),
      liveBonus: u.liveBonus,
      minScore: u.minScore,
      maxScore: u.maxScore,
      method: methodOf(u),
    };
  });
  return {
    song: oneSong ? songs[0] : undefined,
    plays,
    liveCount: plan.liveCount,
    durationSec: planDurationSec(plan, timeForSongs(songFor)),
    lbCost: plan.lbCost,
  };
}

/**
 * 「編成で合わせる」の候補 → プラン。bulkFraction と multi は持っているプランをそのまま使う。
 * current / single は今の候補づくりでは出てこないが、型として残っているので 1 回のプランに写す。
 */
export function planOfChoice(choice: ModeAChoice, basePoint: number): PlanLike {
  const form = choice.form;
  if (form.type === "bulkFraction" || form.type === "multi") return form.plan;
  const one = (unit: Omit<MultiLiveUnit, "basePoint" | "pt" | "count">): PlanLike => ({
    units: [{ basePoint, pt: choice.totalPt, count: 1, ...unit }],
    liveCount: 1,
    lbCost: unit.liveBonus,
  });
  if (form.type === "current") {
    return one({ liveBonus: form.lb ?? 0, minScore: form.scoreRange.min, maxScore: form.scoreRange.max });
  }
  const p = form.plan;
  return one({ liveBonus: p.liveBonus, bonus: p.bonus, minScore: p.minScore, maxScore: p.maxScore });
}

/** 候補の行で指す 1 回。組み替える回が 1 つだけならその回、ほかは最後の回。 */
function keyPlay(view: PlanView): PlayView {
  const changed = view.plays.filter((p) => p.bonus !== undefined);
  return changed.length === 1 ? changed[0] : view.plays[view.plays.length - 1];
}

function songTitles(view: PlanView): string[] {
  const titles = view.song ? [view.song.title] : view.plays.map((p) => p.song?.title ?? "");
  return [...new Set(titles)];
}

export interface AltView {
  /** 見出し。折り返してよい所で区切った断片（入る限り断片の中では折り返さない）。 */
  title: string[];
  /** 見出しの下の 1 行。今の 1 枚と違う所だけを出す（スコアは常に出す）。 */
  meta: string[];
}

function bonusTargets(view: PlanView): number[] {
  return [...new Set(view.plays.flatMap((p) => (p.bonus === undefined ? [] : [p.bonus])))];
}

/** 組み替えの見出し。組み替えが無ければ「今の編成のまま」。 */
function bonusTitle(alt: PlanView): string[] {
  const key = keyPlay(alt);
  const targets = bonusTargets(alt);
  if (targets.length === 0) return ["今の編成のまま"];
  if (targets.length === 1 && key.bonus !== undefined && alt.liveCount > 1 && key.ord)
    return [`${key.ord}を`, `ボーナス ${targets[0]}% に組み替え`];
  return [`ボーナス ${targets.join("%・")}% に組み替え`];
}

/** 曲名の断片。曲が複数なら「・」でつなぐ（断片の境目で折れても続きと分かるよう、記号は前の断片に付ける）。 */
function songChunks(names: string[], tail = ""): string[] {
  return names.map((n, i) => (i < names.length - 1 ? `${n}・` : `${n}${tail}`));
}

/**
 * 「どちらでもよい」の見出し。曲が替わるか・組み替えるかの両方を、今の 1 枚と比べて書く。
 *  - 曲が同じ: 組み替えの見出し
 *  - 曲が替わり、組み替える: 「曲名で」「ボーナス N% に組み替え」
 *  - 曲が替わり、今の 1 枚は組み替えるがこの行は組み替えない: 「今の編成のまま、」「曲名」「に替える」
 *  - 曲が替わるだけ: 「曲名」「に替える」
 */
function bothTitle(alt: PlanView, current: PlanView): string[] {
  const names = songTitles(alt);
  if (names.join("\n") === songTitles(current).join("\n")) return bonusTitle(alt);
  if (bonusTargets(alt).length > 0) return [...songChunks(names, "で"), ...bonusTitle(alt)];
  if (bonusTargets(current).length > 0) return ["今の編成のまま、", ...songChunks(names), "に替える"];
  return [...songChunks(names), "に替える"];
}

/**
 * 「ほかのやり方」の 1 行。今の 1 枚（current）と比べて、違う所だけを書く。
 *  - 編成で合わせる（bonus）: 組み替える先のボーナスを見出しにする
 *  - 曲で合わせる（song）: 曲名を見出しにする
 *  - どちらでもよい（both）: 曲と組み替えの違う方を見出しにする
 */
export function buildAltView(alt: PlanView, current: PlanView, by: "bonus" | "song" | "both"): AltView {
  const key = keyPlay(alt);
  const curKey = keyPlay(current);
  let title: string[];
  if (by === "bonus") title = bonusTitle(alt);
  else if (by === "both") title = bothTitle(alt, current);
  else {
    const names = songTitles(alt);
    const same = names.join("\n") === songTitles(current).join("\n");
    title = same ? songChunks(names) : [...songChunks(names), "に替える"];
  }
  const meta = [`スコア ${key.minScore.toLocaleString()}〜${key.maxScore.toLocaleString()}`];
  if (key.liveBonus !== curKey.liveBonus) meta.push(`${key.liveBonus}炊き`);
  if (key.method !== curKey.method) meta.push(METHOD_LABEL[key.method]);
  if (alt.liveCount !== current.liveCount) meta.push(`${alt.liveCount}回`);
  if (alt.durationSec !== undefined && minutesOf(alt.durationSec) !== minutesOf(current.durationSec))
    meta.push(`約${minutesOf(alt.durationSec)}分`);
  if (alt.lbCost !== current.lbCost) meta.push(`使うLB ${alt.lbCost}個`);
  return { title, meta };
}

/** formatApproxMinutes と同じ丸め（切り上げ・最低 1 分）。比べるために数で持つ。 */
export function minutesOf(sec: number | undefined): number | undefined {
  if (sec === undefined || !Number.isFinite(sec)) return undefined;
  return Math.max(1, Math.ceil(sec / 60));
}
