/**
 * GitHub Actions を Worker から起動する（workflow_dispatch）。5分ごとの見回り（finals.ts などと同じ Cron）から呼ぶ。
 *
 * 2026-10-31（Nori「進めよう」・AssistTools #183）:
 * - Actions の schedule は毎回6時間前後遅れる（9/29〜10/10 の実測で中央値 約6時間）。手で起動した実行（workflow_dispatch）はすぐ始まる
 * - マスタの末尾を Range で読む道（旧 masterTail.ts）は Workers の上で動かなかった。Workers の fetch は Accept-Encoding を上書きし、
 *   GitHub は gzip の版の末尾を Content-Encoding なしで返す（`Content-Range: …/151091`＝圧縮後の大きさ）。そのため event 223 が events に入らず、
 *   開始の告知と収集が止まった。events.json（2.9MB）は Actions 側で全部読む
 *
 * 起動するもの:
 * 1. 解析ジョブ（border-analysis.yml）: 毎日 22:45・10:45（日本時間）から15分のうちに1回。起動できたら kv `dispatch:analysis` に時刻を残す
 *    （1日2行。失敗したら次の見回りでもう一度）
 * 2. 日程の取り込み（border-schedule.yml。analyze.ts --schedule-only）: これから始まる回が events に無いあいだ、毎時0〜4分の見回りで1回。
 *    開催中は終了まで24時間を切ってから（次の回がマスタに載るのは前の回の終了の前後）。入ったら止まる。状態を持たないので書き込みは0
 * 3. カード・イベントの取り込み（refresh-card-data.yml）: 毎日 0:05・12:05・15:05・20:05・21:05（日本時間）から15分のうちに1回。
 *    起動の窓・やり直し・二重起動の防ぎ方は 1 と同じで、kv `dispatch:cards` に時刻を残す（1日5行）（2026-11-30）
 *    - Actions の schedule（6時間おき）は遅れて実際は1日2回しか走らず、12:00 のガチャ・15:00 開始の回が数時間〜半日遅れていた
 *    - 時刻の決め方は CARD_REFRESH_SLOTS_JST の注。昼の時刻（12:05）は CARD_MIDDAY_SLOT_JST の1か所
 *    - 中身が前回と同じなら、取り込みはコミットしない（scripts/lib/cardDataOutput.mjs）。CI もデプロイしない（ci.yml の check の if）。
 *      なので起動を増やしても Pages のデプロイは増えない
 * 4. 楽曲データの取り込み（refresh-music-data.yml）: 毎日 3:15・15:15・22:15（日本時間）から15分のうちに1回。
 *    kv `dispatch:music` に時刻を残す（1日3行）（2026-12-08、Nori「変えましょう」）
 *    - Actions の schedule（3:13）は 12/8 に一日中走らず（GitHub 側。ほかの schedule も 12/7 22:15 から止まった）、
 *      12/1 公開の曲 797 のジャケットの直し（#305）が本番に届かなかった
 *    - 時刻の決め方は MUSIC_REFRESH_SLOTS_JST の注。中身が前回と同じならコミットしない（ワークフローの Detect changes）ので、
 *      Pages のデプロイは増えない
 * - 鍵（GITHUB_DISPATCH_TOKEN）が無ければ起動しない（入れる前にデプロイしても何も壊れない）
 * ★ CPU 10ms の枠: ふだんの見回りは時刻の計算だけで終わる（D1 も読まない）
 */
import { USER_AGENT } from './collect.ts'
import { activeEvent, kvGet, kvSet } from './db.ts'
import type { Env } from './env.ts'

const M = 60_000
const H = 60 * M

export const GITHUB_REPO = 'Sekai-Master/AssistTools'
export const ANALYSIS_WORKFLOW = 'border-analysis.yml'
export const SCHEDULE_WORKFLOW = 'border-schedule.yml'
export const CARD_REFRESH_WORKFLOW = 'refresh-card-data.yml'
export const MUSIC_REFRESH_WORKFLOW = 'refresh-music-data.yml'
type Slot = readonly [number, number]
/** 解析ジョブを起動する時刻（UTC の 時・分）。22:45・10:45 JST。マラソンは 20:59 終了で、sekai.best の最終サンプルは 21:15 ごろ */
export const ANALYSIS_SLOTS_UTC: readonly Slot[] = [
  [13, 45],
  [1, 45],
]
/** 起動の時刻からこの時間のうちに起動できなければ、その回は諦める（次の回か Actions の schedule が拾う） */
const ANALYSIS_WINDOW_MS = 15 * M

/**
 * カード・イベントの取り込みの、昼の時刻（日本時間の 時・分）。ガチャの開始とイベントの表示の開始（12:00）を拾う。
 * ★ 2026-11-30 Nori 決定で 12:05。ガチャの時間帯にメンテナンスが延びた日は、マスタの公開時刻を過ぎていれば
 *   ゲームより先に出ることがある（延長はまれで、先に出ても数十分）。扱いを変えるならこの1つだけ直す
 */
export const CARD_MIDDAY_SLOT_JST: Slot = [12, 5]
/**
 * カード・イベントの取り込み（refresh-card-data.yml）を起動する時刻（日本時間の 時・分）。
 * 上流のマスタ（2026-11-30 時点）の公開の時刻の分布から決めた（直近1年のカードの releaseAt は 0:00・12:00・15:00 だけ）:
 */
export const CARD_REFRESH_SLOTS_JST: readonly Slot[] = [
  // 誕生日のカード（0:00 公開）
  [0, 5],
  // ガチャのカードとイベントの表示の開始（12:00）。ワールドリンク（20:00 開始）も表示は 12:00
  CARD_MIDDAY_SLOT_JST,
  // マラソン・チアフルの開始と、報酬のカード（15:00）
  [15, 5],
  // 表示が何日も前から始まる周年のワールドリンク（表示の扱いが startAt に戻るので、開始の 20:00 に公開）
  [20, 5],
  // 表示と開始が同時のチアフルカーニバル（21:00）
  [21, 5],
]
const jstToUtc = ([h, m]: Slot): Slot => [(h + 15) % 24, m]
export const CARD_REFRESH_SLOTS_UTC: readonly Slot[] = CARD_REFRESH_SLOTS_JST.map(jstToUtc)
/**
 * 楽曲データの取り込み（refresh-music-data.yml）を起動する時刻（日本時間の 時・分）。
 * 曲の公開の時刻（publishedAt）は、2025-12〜2026-12 の 60 曲ほどで 15:00 がほとんど、ほかに 22:05・20:15・0:00 がまれにある。
 * 取り込みは公開日を過ぎた曲だけを入れる（scripts/refresh-music-data.js）ので、公開の後に起動する:
 */
export const MUSIC_REFRESH_SLOTS_JST: readonly Slot[] = [
  // 夜中の拾い直し（0:00 公開の曲と、後から届いたジャケット）。前の Actions の schedule（3:13）の代わり
  [3, 15],
  // 15:00 公開の曲。カードの取り込み（15:05）と push がぶつかりにくいよう 10 分ずらす（ぶつかってもワークフローがやり直す）
  [15, 15],
  // 20:15・22:05 公開の曲と、15:00 の回で間に合わなかったジャケット
  [22, 15],
]
export const MUSIC_REFRESH_SLOTS_UTC: readonly Slot[] = MUSIC_REFRESH_SLOTS_JST.map(jstToUtc)
/** 日程の取り込みは毎時この分より前の見回りでだけ（5分ごとの Cron で1時間に1回） */
const SCHEDULE_RUN_MINUTES = 5
/** 開催中の回の終了までこの時間を切ったら、次の回を探し始める */
const SCHEDULE_BEFORE_END_MS = 24 * H

export type DispatchResult = { status: 'idle' } | { status: 'skip'; reason: string } | { status: 'dispatched'; workflow: string }

type Fetcher = typeof fetch

/** いまがどれかの時間帯（UTC の 時・分 から windowMs のあいだ）なら、その始まり（ミリ秒）。外なら null。UTC の日付をまたぐ時間帯も拾う */
export function slotStartIn(now: number, slotsUtc: readonly Slot[], windowMs: number): number | null {
  const d = new Date(now)
  for (const dayOffset of [0, -1]) {
    for (const [h, m] of slotsUtc) {
      const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dayOffset, h, m)
      if (now >= start && now < start + windowMs) return start
    }
  }
  return null
}

/** いまが解析ジョブの起動の時間帯なら、その時間帯の始まり（ミリ秒）。外なら null */
export function analysisSlotStart(now: number): number | null {
  return slotStartIn(now, ANALYSIS_SLOTS_UTC, ANALYSIS_WINDOW_MS)
}

/** いまがカード・イベントの取り込みの起動の時間帯なら、その時間帯の始まり（ミリ秒）。窓の長さは解析ジョブと同じ15分 */
export function cardRefreshSlotStart(now: number): number | null {
  return slotStartIn(now, CARD_REFRESH_SLOTS_UTC, ANALYSIS_WINDOW_MS)
}

/** いまが楽曲データの取り込みの起動の時間帯なら、その時間帯の始まり（ミリ秒）。窓の長さは解析ジョブと同じ15分 */
export function musicRefreshSlotStart(now: number): number | null {
  return slotStartIn(now, MUSIC_REFRESH_SLOTS_UTC, ANALYSIS_WINDOW_MS)
}

/**
 * GitHub の API を待つ上限（ミリ秒）。応答しないまま 5 分ごとの見回りを握り続けないように（#311）。
 * ふだんの workflow_dispatch は 1 秒もかからない
 */
export const DISPATCH_TIMEOUT_MS = 10_000

/** workflow_dispatch を投げる。成功なら null、失敗（時間切れを含む）ならその理由 */
export async function dispatchWorkflow(
  token: string,
  workflow: string,
  fetcher: Fetcher = fetch,
  timeoutMs: number = DISPATCH_TIMEOUT_MS,
): Promise<string | null> {
  let res: Response
  try {
    res = await fetcher(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${workflow}/dispatches`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ ref: 'main' }),
    })
  } catch (err) {
    return `${workflow} を起動できなかった（${err instanceof Error ? err.message : String(err)}）`
  }
  if (res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  const text = await res.text().catch(() => '')
  return `${workflow} の起動が ${res.status}（${text.slice(0, 200)}）`
}

/**
 * 時間帯ごとに1回だけ起動する（解析ジョブ・カードと楽曲の取り込みで共通）。
 * 起動できたら kv に時刻を残し、同じ時間帯の次の見回りでは起動しない。失敗したら残さず、次の見回りでもう一度
 */
async function dispatchOncePerSlot(
  env: Env,
  now: number,
  slot: number | null,
  kvKey: string,
  workflow: string,
  fetcher: Fetcher,
): Promise<DispatchResult> {
  if (slot == null) return { status: 'idle' }
  const last = Number((await kvGet(env.DB, kvKey)) ?? '0')
  if (last >= slot) return { status: 'idle' }
  if (!env.GITHUB_DISPATCH_TOKEN) return { status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' }
  const err = await dispatchWorkflow(env.GITHUB_DISPATCH_TOKEN, workflow, fetcher)
  if (err) return { status: 'skip', reason: err }
  await kvSet(env.DB, kvKey, now, now)
  return { status: 'dispatched', workflow }
}

/** 1. 解析ジョブ: 22:45・10:45 JST から15分のうちに1回 */
export function runAnalysisDispatch(env: Env, now: number, fetcher: Fetcher = fetch): Promise<DispatchResult> {
  return dispatchOncePerSlot(env, now, analysisSlotStart(now), 'dispatch:analysis', ANALYSIS_WORKFLOW, fetcher)
}

/** 3. カード・イベントの取り込み: 0:05・12:05・15:05・20:05・21:05 JST から15分のうちに1回 */
export function runCardRefreshDispatch(env: Env, now: number, fetcher: Fetcher = fetch): Promise<DispatchResult> {
  return dispatchOncePerSlot(env, now, cardRefreshSlotStart(now), 'dispatch:cards', CARD_REFRESH_WORKFLOW, fetcher)
}

/** 4. 楽曲データの取り込み: 3:15・15:15・22:15 JST から15分のうちに1回 */
export function runMusicRefreshDispatch(env: Env, now: number, fetcher: Fetcher = fetch): Promise<DispatchResult> {
  return dispatchOncePerSlot(env, now, musicRefreshSlotStart(now), 'dispatch:music', MUSIC_REFRESH_WORKFLOW, fetcher)
}

/** 2. 日程の取り込み: これから始まる回が events に無いあいだ、1時間に1回 */
export async function runScheduleDispatch(env: Env, now: number, fetcher: Fetcher = fetch): Promise<DispatchResult> {
  if (new Date(now).getUTCMinutes() >= SCHEDULE_RUN_MINUTES) return { status: 'idle' }
  const upcoming = await env.DB.prepare('SELECT 1 AS x FROM events WHERE start_at > ?1 LIMIT 1').bind(now).first()
  if (upcoming) return { status: 'idle' }
  const active = await activeEvent(env.DB, now)
  if (active && active.aggregateAt - now > SCHEDULE_BEFORE_END_MS) return { status: 'idle' }
  if (!env.GITHUB_DISPATCH_TOKEN) return { status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' }
  const err = await dispatchWorkflow(env.GITHUB_DISPATCH_TOKEN, SCHEDULE_WORKFLOW, fetcher)
  if (err) return { status: 'skip', reason: err }
  return { status: 'dispatched', workflow: SCHEDULE_WORKFLOW }
}
