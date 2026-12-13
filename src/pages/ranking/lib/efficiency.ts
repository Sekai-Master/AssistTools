/**
 * 楽曲の効率ランキング。用途によって「効率」の定義も、使うスコア式も変わるのが要点。
 *
 *   手動周回    : 協力ライブ  律速は時間     → Pt / 時間
 *   ひとりで周回: ソロ        律速は時間     → Pt / 時間（みんなでライブが無いイベント向け）
 *   オート周回  : ソロ(オート) 律速はライボ   → Pt / プレイ（放置なので時間はコストにならない）
 *   チャレライ  : ソロ        1日1回        → スコア / プレイ
 *
 * 同じ「効率」という言葉で4つとも別物を指すので、混ぜて並べると必ず誤読される。
 * 実際、手動1位の独りんぼエンヴィーはオートでは3600位台、
 * オート1位級のメルト・初音天地開闢神話は手動では3600位台に沈む。
 *
 * ## スコアの式（xfl03/sekai-calculator に準拠）
 *
 *   rate  = base + Σ(各枠の実効スコアアップ% × skillScore[i] / 100)
 *   score = floor(rate × 総合力 × 4)
 *
 * base には難易度係数とコンボ係数が畳み込み済みなので、別途掛けない。
 * ライブ種別で base と skillScore の組が変わる:
 *
 *   ソロ/チャレライ : baseScore                     × skillScoreSolo
 *   協力ライブ      : baseScore + feverScore × 0.5  × skillScoreMulti
 *   オート          : baseScoreAuto                 × skillScoreAuto
 *
 * ## スキルの効き方がソロと協力でまるで違う（ここが混乱の元）
 *
 * 編成は5枚・部屋は5人だが、**1曲のなかにスキルの発動タイミングは6箇所ある**。
 * skill_score_* が長さ6の配列なのはそのため。中身はソロと協力で別物:
 *
 *   ソロ  … 編成5枚が1回ずつ ＋ 最後にリーダー（編成の一番左）がもう1回 = 6回。
 *           1〜5回目の発動順は選べないので、5枚は平均値（期待値）で置く。
 *   協力  … 参加5人が1回ずつ ＋ アンコールで1回 = 6回。各発動で乗るのは
 *           「実効値」＝ リーダー100% ＋ サブ4枚が各20% を合算した値。
 *
 * 実効値はコミュニティで使われている概念そのままで、ついぼの「150/710/31.3」表記なら
 * リーダー150%・内部値（5枚合計）710・総合力31.3万 なので 150 + (710-150)×0.2 = 262。
 *
 * 協力の実効値は本来「その発動枠を取った人の値」だが、部屋の顔ぶれは曲によらないので
 * 6枠すべてに同じ値を置いても**曲の順位は変わらない**（全曲に同じ係数が掛かるだけ）。
 * 変わるのは表示される絶対Ptの方だけ。
 *
 * 協力で他人が効くのはスコアではなくイベントPtの側（下記）。「ついぼで強い人を呼ぶと
 * 単価が上がる」のは、イベントPtの式に他4人の合計スコアが入るから。
 *
 * ## イベントポイント
 *
 * 丸めの作法は calcLivePt.ts に集約（ゲーム内実測で確定済み）。ここでは係数だけ差し替える。
 *
 *   ソロ/オート : 100 + floor(スコア / 20000)
 *   協力        : 110 + floor(自スコア / 17000) + min(16, floor(他4人合計 / 340000))
 *
 * スコアが式に入るため、**総合力が変わるとランキングの順位が入れ替わる**。
 * 総合力が低いと定数項が支配的で「基礎点 ÷ 曲長」がほぼ全て、
 * 総合力が高くなるほど譜面そのものの質（baseScore）が順位を動かす。
 */

import { calcLivePt, calcMultiLivePt } from "../../analyzer/lib/calcLivePt";
// 1プレイの「曲以外」の秒数はサイト全体で1か所に置く（ランキングと周回プランで
// 同じ値が別々に置かれ、2.7倍食い違っていた。2026-08-11 に統合）。
import { OVERHEAD_SEC } from "../../../lib/overhead";
import { playsUntilEmpty } from "./lbRun";

/**
 * ランキングの種類。
 *
 * manual は画面では「みんなで周回」（2026-11-18 に「手動周回」から改名。値の名前 manual はそのまま）。
 * solo は「ひとりでライブを手で周回する」。みんなでライブが止まったイベント
 * （2026-11-18 23:00〜）でみんなで周回の代わりに使う。スコアはチャレライと同じソロ式、
 * イベントPtは calcLivePt（ひとりでライブの式）、並べ替えはみんなで周回と同じ時間あたり。
 */
export type RankingMode = "manual" | "solo" | "auto" | "challenge";

/**
 * 「ひとりで」タブの並べ方（2026-11-25）。
 *
 *   hour … 時間あたりのイベントPt（既定。律速が時間の人向け）
 *   play … 1回あたりのイベントPt（律速がライボの人向け。長尺・高基礎点の曲が上に来る）
 *
 * ★ play でもスコアとPtの式はひとりでライブのまま（手で叩いた AP の理論値）。オートのタブは
 *   オートのスコア（別の式で、同じ曲でも低い）で 1 回あたりを出すので、数字は一致しない。
 */
export type SoloBy = "hour" | "play";

/** スコア式の種別。ランキングの種類から一意に決まる。 */
export type LiveType = "multi" | "solo" | "auto";

export const LIVE_BY_MODE: Record<RankingMode, LiveType> = {
  manual: "multi",
  solo: "solo",
  auto: "auto",
  challenge: "solo",
};

/** 協力ライブのフィーバー加点。sekai-calculator と同じく base に 0.5 倍で足す。 */
export const FEVER_RATE = 0.5;

/** 協力ライブでサブ（リーダー以外の4枚）のスキルが効く割合。 */
export const MULTI_SUB_RATE = 0.2;

/** 編成のカード枚数。 */
export const DECK_SIZE = 5;

/** 1曲あたりのスキル発動回数。カードは5枚だが発動は6回（最後の1回はリーダー／アンコール）。 */
export const SKILL_SLOTS = 6;

/**
 * 協力ライブの「実効値」。ついぼで交換しているあの数字。
 *
 *   実効値 = リーダー + (内部値 - リーダー) × 0.2
 *
 * 内部値は編成5枚のスコアアップ合計。「150/710/31.3」なら 150 + 560×0.2 = 262。
 */
export function multiEffectiveSkill(skillLeader: number, skillTotal: number): number {
  return skillLeader + Math.max(0, skillTotal - skillLeader) * MULTI_SUB_RATE;
}

/** 1曲1難易度ぶんの入力。 */
export interface EfficiencyEntry {
  musicId: string;
  title: string;
  difficulty: string;
  playLevel: number | null;
  /**
   * レベルに「+」が付く譜面（v7.2.0 から。表示だけ。src/lib/musicLevel.ts）。
   * 並べ替え・絞り込み・計算は playLevel の数だけを見る。
   */
  isPlus?: boolean;
  noteCount: number | null;
  /** スキル無しでAPしたときのスコア率（ソロ）。 */
  baseScore: number | null;
  /** スキル発動6枠それぞれの重み（ソロ）。 */
  skillScoreSolo: number[] | null;
  /** オート時のスコア率。 */
  baseScoreAuto: number | null;
  /** オート時のスキル枠重み。 */
  skillScoreAuto: number[] | null;
  /** 協力ライブのスキル枠重み。 */
  skillScoreMulti: number[] | null;
  /** 協力ライブのフィーバー加点ぶん。 */
  feverScore: number | null;
  /** 曲長（秒）。難易度によらず同じ。 */
  musicTime: number | null;
  /** イベント基礎点。難易度によらず同じ。 */
  eventRate: number | null;
}

export interface EfficiencyParams {
  /** 総合力。 */
  power: number;
  /** イベントボーナス（%）。0.5刻みを取りうるので小数を許す。 */
  bonus: number;
  /** 焚き数（0〜10）。 */
  taki: number;
  /** リーダー（編成の一番左）のスコアアップ（%）。「150/710/31.3」の 150。 */
  skillLeader: number;
  /** 内部値＝編成5枚のスコアアップ合計（%）。「150/710/31.3」の 710。 */
  skillTotal: number;
  /** ロード・リザルト等の固定オーバーヘッド（秒）。 */
  overheadSec: number;
}

/**
 * 入力なしで開いたときの前提値。
 * 「だいたいこのへんの人が回している」という想定で、順位の目安を出すためだけのもの。
 * 画面には必ずこの値を明示して、ユーザーが自分の条件に差し替えられるようにする。
 */
export const DEFAULT_PARAMS: EfficiencyParams = {
  power: 250_000,
  bonus: 400,
  taki: 5,
  skillLeader: 150,
  skillTotal: 650,
  // ★ 協力ライブ（手動）の実測値。src/lib/overhead.ts が正本。
  overheadSec: OVERHEAD_SEC.multi,
};

/**
 * ロスの既定値はモードで違う。**値の正本は src/lib/overhead.ts**。
 *
 * ★ 手動（協力ライブ）はマッチング・部屋待ち・支援者交代を含むので長い。
 *   オートはロードとリザルト送りだけなので短い。ここを共通の1つにすると、
 *   どちらかのモードで必ず外れる。
 */
export const DEFAULT_OVERHEAD_SEC: Record<RankingMode, number> = {
  manual: OVERHEAD_SEC.multi,
  /**
   * ★ ひとりでライブの手動周回は OVERHEAD_SEC.solo（実測前の仮の値。2026-11-18 Nori 決定）。
   *   編成ビルダーと楽曲比較のソロ（下の OVERHEAD_BY_LIVE.solo）も同じ値を読み、
   *   画面ごとに違うソロのロスを持たない。ユーザーは「1曲あたりのロス」で上書きできる。
   *   測れたら src/lib/overhead.ts の solo を直す（ここに数字を書かない）。
   */
  solo: OVERHEAD_SEC.solo,
  auto: OVERHEAD_SEC.auto,
  challenge: OVERHEAD_SEC.challenge,
};

/**
 * ライブ種別ごとのロス。**種別を選ばせる画面はこれを使う。**
 *
 * ★ 編成ビルダーの比較は種別（協力／ソロ／オート）を選べるのに、ロスは
 *   協力ライブ用の値で固定されていた。オートで比べても協力のロスで Pt/時 を
 *   出していて、ランキングのオートと数字が合わなくなる（2026-08-11 修正）。
 */
export const OVERHEAD_BY_LIVE: Record<LiveType, number> = {
  multi: OVERHEAD_SEC.multi,
  auto: OVERHEAD_SEC.auto,
  // ★ ひとりでライブのロスはサイト全体で OVERHEAD_SEC.solo の 1 つ（効率曲ランキングの「ひとりで周回」と同じ）。
  solo: OVERHEAD_SEC.solo,
};

/** 計算で足すフィールド。入力側の型は呼び出し元のものを保つ（ジャケット等を落とさない）。 */
export interface EfficiencyMetrics {
  /** 1プレイのスコア。 */
  score: number;
  /** 1プレイのイベントポイント（焚き倍率込み）。チャレライでは 0。 */
  eventPt: number;
  /** 1プレイの所要秒（曲長＋オーバーヘッド）。 */
  cycleSec: number;
  /** 並べ替えに使う値。モードによって意味が変わる。 */
  metric: number;
  /**
   * 1位を100としたときの相対値。画面には出していない（2026-11-19 の表の直しで列を削り、
   * 既定でも絶対値を出すようにした）。並びの比較の値として残す。
   */
  index: number;
  /** 参考: 時間あたりのイベントポイント。 */
  ptPerHour: number;
}

export type EfficiencyResult = EfficiencyEntry & EfficiencyMetrics;

/** ライブ種別ごとの base（スキル無しのスコア率）。 */
export function baseRate(e: EfficiencyEntry, live: LiveType): number | null {
  if (live === "auto") return e.baseScoreAuto;
  if (e.baseScore == null) return null;
  if (live === "solo") return e.baseScore;
  // 協力はフィーバーぶんが乗る。無い曲は他と条件が揃わないので混ぜない。
  if (e.feverScore == null) return null;
  return e.baseScore + e.feverScore * FEVER_RATE;
}

/** ライブ種別ごとのスキル枠重み。長さ6でなければ計算しない（黙って偽スコアを出さない）。 */
export function skillWeights(e: EfficiencyEntry, live: LiveType): number[] | null {
  const w = live === "auto" ? e.skillScoreAuto : live === "multi" ? e.skillScoreMulti : e.skillScoreSolo;
  return w?.length === SKILL_SLOTS ? w : null;
}

/**
 * スコアを出す。データが欠けていれば null。
 *
 * ソロ: 1〜5回目は発動順が選べないので内部値の平均、6回目だけリーダー。
 * 協力: 実効値が6回すべてに同じだけ掛かる。
 */
export function calcScore(e: EfficiencyEntry, params: EfficiencyParams, live: LiveType): number | null {
  const base = baseRate(e, live);
  const weights = skillWeights(e, live);
  if (base == null || weights == null) return null;

  let skillTerm: number;
  if (live === "multi") {
    const effective = multiEffectiveSkill(params.skillLeader, params.skillTotal);
    skillTerm = effective * weights.reduce((s, w) => s + w, 0);
  } else {
    const avgOfDeck = params.skillTotal / DECK_SIZE;
    const head = weights.slice(0, DECK_SIZE).reduce((s, w) => s + w, 0);
    skillTerm = avgOfDeck * head + params.skillLeader * weights[DECK_SIZE];
  }

  return Math.floor((base + skillTerm / 100) * params.power * 4);
}

/** ライブ種別ごとのイベントポイント。丸めは実測で確定した calcLivePt 系に委ねる。 */
export function eventPtFor(
  live: LiveType,
  score: number,
  eventRate: number,
  params: EfficiencyParams
): number {
  if (live === "multi") return calcMultiLivePt(eventRate, params.bonus, score, params.taki);
  return calcLivePt(eventRate, params.bonus, score, params.taki);
}

/**
 * 同点の並び替え: 曲が短い順。**曲長が無い曲は最後**（0 秒として最短扱いにしない。外部の監査 D-H8）。
 */
function byMusicTime(a: { musicTime: number | null }, b: { musicTime: number | null }): number {
  if (a.musicTime == null || b.musicTime == null) {
    return (a.musicTime == null ? 1 : 0) - (b.musicTime == null ? 1 : 0);
  }
  return a.musicTime - b.musicTime;
}

/**
 * ランキングを作る。返り値は metric の降順。
 *
 * metric の定義:
 *   manual    … 時間あたりイベントPt（協力ライブの式）
 *   solo      … 時間あたりイベントPt（ひとりでライブの式）。opts.soloBy が "play" なら 1プレイあたりイベントPt
 *   auto      … 1プレイあたりイベントPt（放置前提なので時間を割らない）
 *   challenge … 1プレイあたりスコア
 *
 * opts.soloBy は solo のときだけ効く（ほかのモードでは無視する）。並べる量が変わるだけで、
 * score・eventPt・cycleSec・ptPerHour の値と、同点の扱い（短い曲→ID順）は変わらない。
 */
export function rankSongs<T extends EfficiencyEntry>(
  entries: T[],
  params: EfficiencyParams,
  mode: RankingMode,
  opts: { soloBy?: SoloBy } = {},
): (T & EfficiencyMetrics)[] {
  const live = LIVE_BY_MODE[mode];
  // 手で叩くモード（協力・ひとり）。1周の秒数（Pt/時）を出すので曲長が要る。
  const handPlayed = mode === "manual" || mode === "solo";
  // ひとりでの「1回あたり」だけは、手で叩いても 1 プレイの Pt で並べる（律速がライボの人向け）。
  const soloPerPlay = mode === "solo" && opts.soloBy === "play";
  // 手で叩くモードは時間が律速なので、既定は時間あたりで並べる。
  const perHour = handPlayed && !soloPerPlay;
  const scored: (T & Omit<EfficiencyMetrics, "index">)[] = [];

  for (const e of entries) {
    // 必須フィールドはモードごとに違う。チャレライは曲長も基礎点も metric に無関係なので、
    // それを理由に曲を落とすと「メタが揃っていない新曲だけ消える」ことになる。
    // ★ ひとりでは並べ方によらず曲長を要る（行に Pt/時 を出す。並べ方を替えて曲が増減しないように）。
    if (handPlayed && e.musicTime == null) continue;
    if (mode !== "challenge" && e.eventRate == null) continue;

    const score = calcScore(e, params, live);
    if (score == null) continue;

    const cycleSec = (e.musicTime ?? 0) + params.overheadSec;
    const eventPt = mode === "challenge" ? 0 : eventPtFor(live, score, e.eventRate!, params);
    // ★ 曲長が無い曲（1 回あたりで並べるオート・チャレライにだけ残る）は、1 周がロスの秒数だけに
    //   なって時間あたりが化けるので 0 にする（外部の監査 D-H8）。
    const ptPerHour = e.musicTime != null && cycleSec > 0 ? (eventPt / cycleSec) * 3600 : 0;

    const metric = perHour ? ptPerHour : mode === "auto" || soloPerPlay ? eventPt : score;
    scored.push({ ...e, score, eventPt, cycleSec, metric, ptPerHour });
  }

  // 同値のときは曲が短い順（実運用で有利な方を上に）、それも同じならID順で安定させる。
  scored.sort(
    (a, b) => b.metric - a.metric || byMusicTime(a, b) || a.musicId.localeCompare(b.musicId),
  );

  // 指数は 1位=100。画面には出していない（2026-11-19 の表の直しで列を削った）。並びの比較の値として残す。
  const top = scored.length > 0 ? scored[0].metric : 0;
  return scored.map((r) => ({ ...r, index: top > 0 ? (r.metric / top) * 100 : 0 }));
}

/** 窓付きランキングで各曲に付く値。 */
export interface WindowMetrics {
  /** その時間内に回せる回数。 */
  plays: number;
  /** その時間内に稼げるイベントPtの合計。**これが並べ替えの軸**。 */
  totalPt: number;
  /** 実際に使う秒数（回しきれない最後の1回は含めない）。 */
  usedSec: number;
  /** 何で止まるか。曲ごとに変わるので必ず添えて出す。 */
  limitedBy: "lb" | "plays" | "time" | "none";
}

export interface WindowOptions {
  /** 使える時間（秒）。 */
  windowSec: number;
  /** いま持っているライブボーナス。 */
  startLB: number;
  /** ライボの所持上限。 */
  lbCap: number;
  /** オートの残り回数。 */
  maxPlays: number;
  /** 自然回復を数えるか。 */
  regen: boolean;
  /**
   * ライボが足りなくなったら石・ドリンクで注ぎ足す前提にするか。
   * ★ **これで答えが正反対になる。** 注ぎ足さないならライボが先に尽きて
   *   「1回が濃い曲」が勝ち、注ぎ足すなら時間が制約になって「短い曲」が勝つ。
   */
  refill: boolean;
}

/**
 * 「この時間内に稼げる合計イベントPt」で並べ替える。
 *
 * ── なぜ既存の3モードで足りないか ─────────────────────────────
 * オートタブは Pt/プレイ で並べている。「放置なので時間はコストにならない」
 * という前提だからで、普段はそれで正しい。
 * だが**オートの回数は毎日4:00に消える**（lbRun.ts の規則3）。
 * 「4:00まであと2時間」のような締切のある窓では、1回あたりの効率ではなく
 * **その窓に何回詰め込めるか**が効く。
 *
 * ── 何が起きるか（実測 2026-08-18・総合力25万/ボーナス400%/MASTER/ロス33秒）──
 * 最適解は「**残り時間内にライボか回数を使い切れる、いちばん長い曲**」になる。
 * 残り2時間・PRECIOUS・ライボ50 で焚き数を振ると:
 *
 *   5焚き → メルト(182s)        242,000pt  止:ライボ  （＝Pt/プレイ の答えと同じ）
 *   1焚き → ビバハピ(94s)       224,720pt  止:ライボ  （両端どちらでもない曲が勝つ）
 *   0焚き → 独りんぼエンヴィー   52,470pt  止:時間    （＝Pt/時間 の答えと同じ）
 *
 * **1焚きの答えは Pt/プレイ でも Pt/時間 でも出てこない。** ここがこの関数の存在意義。
 *
 * ★ 注意: ライボは翌日へ持ち越せるが、オート回数は4:00で消える。
 *   したがって「窓内の合計最大化」が正しいのは**時間か回数が失われるとき**だけで、
 *   イベント全体で見れば Pt/ライボ（＝焚き数が固定なら Pt/プレイ）が正しい軸。
 *   画面はこの前提を必ず書くこと。
 */
export function rankSongsInWindow<T extends EfficiencyEntry>(
  entries: T[],
  params: EfficiencyParams,
  opts: WindowOptions,
): (T & EfficiencyMetrics & WindowMetrics)[] {
  // ★ 曲長が無い曲は 1 周の秒数が出ないので外す。0 秒扱いにすると、1 周がロスの秒数だけになって
  //   窓に入る回数が化ける（実データの曲長で 2.6 倍。外部の監査 D-H8）。
  const base = rankSongs(entries, params, "auto").filter((r) => r.musicTime != null);
  const scored = base.map((r) => {
    const run = playsUntilEmpty({
      // 注ぎ足す前提なら、ライボは実質無制限として扱う（時間と回数だけが効く）。
      startLB: opts.refill ? Number.MAX_SAFE_INTEGER : opts.startLB,
      taki: opts.refill ? 0 : params.taki,
      cycleSec: r.cycleSec,
      regen: opts.regen,
      lbCap: opts.lbCap,
      maxPlays: opts.maxPlays,
      windowSec: opts.windowSec,
    });
    const totalPt = run.plays * r.eventPt;
    return {
      ...r,
      plays: run.plays,
      totalPt,
      usedSec: run.seconds,
      limitedBy: run.stoppedBy,
      metric: totalPt,
    };
  });

  // 同点なら短い曲を上に（枠が余ったときに融通が利く）、それも同じならID順で安定させる。
  scored.sort(
    (a, b) => b.totalPt - a.totalPt || byMusicTime(a, b) || a.musicId.localeCompare(b.musicId),
  );
  const top = scored.length > 0 ? scored[0].totalPt : 0;
  return scored.map((r) => ({ ...r, index: top > 0 ? (r.totalPt / top) * 100 : 0 }));
}

/**
 * 1曲1行に間引く。並べ替え済みの行（rankSongs・rankSongsInWindow の返り値）から、
 * 曲（musicId）ごとに**最初の行だけ**を残す。並びは変えず、行の中身もそのまま返す。
 *
 * ★ 同じ曲が難易度ごとに並ぶと上位が1曲で埋まる（ひとりで周回の上位7行のうち5行が
 *   独りんぼエンヴィーだった。2026-11-19）。表の既定はこれで間引き、
 *   「難易度ごとに全部並べる」を入れたときだけ間引かない。
 * ★ 同じ曲の難易度どうしが同点でも並べ替えない。rankSongs が先に置いた方（同点なら入力の順）を残す。
 * ★ 難易度・レベルの絞り込みは rows を作る前に済ませておく（絞り込みの中での一番上が残る）。
 * ★ 上位◯件に切るのはこの後。先に切ると、同じ曲の難易度違いで枠が埋まって曲数が減る。
 */
export function bestRowPerSong<T extends { musicId: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (seen.has(r.musicId)) return false;
    seen.add(r.musicId);
    return true;
  });
}
