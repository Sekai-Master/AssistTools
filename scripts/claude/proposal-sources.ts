/**
 * ④ 改善案の追加の材料（proposal-material.ts）を集める。解析ジョブ（analyze.ts）と作り直し（proposal-rerun.ts）が呼ぶ。
 *
 * - どの取得も、失敗したらその材料だけ空にして notes に書く（改善案も解析ジョブも止めない）
 * - 重いマスタ（cards.json 36MB・gachas.json 51MB）は取らない。キャラはサイトの配信データ（リポジトリの public/CardDatas）から引く
 * - 取るもの: 公開の推移（Worker の /v1/border/events/{id}/history、当の回と直近の回）・マスタの eventStories.json（約 0.8MB、バナー）。
 *   形を持っていない呼び手（作り直し）には、公開の /v1/border/events/{id}/shape も
 */
import fs from 'node:fs'
import { RANKS, type EventMeta, type Shape } from '../../workers/border/src/model.ts'
import { RECENT_EVENTS, pastPool, type HistorySample, type ProposalContext } from './proposal-material.ts'

const UA = 'sekaimaster-border-proposal/1.0 (+https://sekaimaster.pages.dev)'
const EVENT_STORIES = 'https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/main/eventStories.json'
const TIMEOUT_MS = 30_000

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function getJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`${new URL(url).pathname} → ${res.status}`)
  return res.json()
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** 公開の推移の応答を読む。形の合わない行は捨てる */
export function parseHistoryRows(raw: unknown): HistorySample[] {
  const rows = (raw as { rows?: unknown })?.rows
  if (!Array.isArray(rows)) return []
  const out: HistorySample[] = []
  for (const r of rows) {
    if (!Array.isArray(r) || num(r[0]) == null || num(r[1]) == null || !Array.isArray(r[2])) continue
    const ranks = new Map<number, { current: number; predicted: number | null; low: number | null; high: number | null; visible: boolean }>()
    for (const x of r[2] as unknown[]) {
      if (!Array.isArray(x) || num(x[0]) == null || num(x[1]) == null) continue
      ranks.set(x[0] as number, { current: x[1] as number, predicted: num(x[2]), low: num(x[3]), high: num(x[4]), visible: x[5] === 1 })
    }
    out.push({ at: r[0] as number, progress: r[1] as number, ranks })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** 公開の形の応答を読む */
export function parseShapeResponse(raw: unknown, eventId: number): Shape[] {
  const ranks = (raw as { ranks?: unknown })?.ranks
  if (!Array.isArray(ranks)) return []
  return ranks
    .filter((r): r is { rank: number; final: number; share: (number | null)[] } => {
      const x = r as Record<string, unknown>
      return num(x?.rank) != null && num(x?.final) != null && Array.isArray(x?.share)
    })
    .map((r) => ({ eventId, rank: r.rank, final: r.final, share: r.share.map((v) => num(v)) }))
}

/** サイトの配信データ（bonuses.json・cards.json）から、バナーの番号→キャラと、その回のイベントボーナスの★4 のキャラ */
export function bonusFourOf(bonuses: unknown, cards: unknown, eventId: number): number[] | null {
  const cb = (bonuses as { cardBonuses?: unknown })?.cardBonuses
  const cs = (cards as { cards?: unknown })?.cards
  if (!Array.isArray(cb) || !Array.isArray(cs)) return null
  const card = new Map((cs as { id?: unknown; ch?: unknown; rarity?: unknown }[]).map((c) => [c?.id, c]))
  const mine = (cb as { eventId?: unknown; cardId?: unknown }[]).filter((x) => x?.eventId === eventId)
  if (mine.length === 0) return null
  return mine.map((x) => card.get(x.cardId)).filter((c) => c?.rarity === '4' && typeof c.ch === 'number').map((c) => c?.ch as number)
}

/** マスタの eventStories.json のバナー（キャラとユニットの組の番号）を、配信データの unitCharacters でキャラの番号に直す */
export function bannerChOf(stories: unknown, bonuses: unknown, eventId: number): number | null {
  if (!Array.isArray(stories)) return null
  const story = (stories as { eventId?: unknown; bannerGameCharacterUnitId?: unknown }[]).find((s) => s?.eventId === eventId)
  const uc = (bonuses as { unitCharacters?: unknown })?.unitCharacters
  if (!story || !Array.isArray(uc)) return null
  const hit = (uc as { id?: unknown; ch?: unknown }[]).find((u) => u?.id === story.bannerGameCharacterUnitId)
  return typeof hit?.ch === 'number' ? hit.ch : null
}

function readLocal(rel: string): unknown {
  return JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
}

export interface GatherInput {
  /** Worker の URL（BORDER_API） */
  api: string
  eventId: number
  events: readonly EventMeta[]
  /** 持っていれば渡す（解析ジョブ）。無ければ公開の形を回ごとに取る */
  shapes?: readonly Shape[]
  exclude: readonly number[]
  fetchImpl?: typeof fetch
}

/** 形を持っていない呼び手のために、比べる相手と当の回の形を公開の API から取る（6 本ずつ並べて） */
async function fetchShapes(input: GatherInput, ev: EventMeta, fetchImpl: typeof fetch): Promise<{ shapes: Shape[]; failed: number }> {
  const ids = input.events
    .filter((e) => e.eventType === 'marathon' && (e.id === ev.id || e.aggregateAt < ev.startAt) && e.id >= 124)
    .map((e) => e.id)
  const shapes: Shape[] = []
  let failed = 0
  for (let i = 0; i < ids.length; i += 6) {
    const got = await Promise.all(ids.slice(i, i + 6).map((id) => getJson(`${input.api}/v1/border/events/${id}/shape`, fetchImpl).then((raw) => parseShapeResponse(raw, id), () => null)))
    for (const g of got) {
      if (g == null) failed++
      else shapes.push(...g)
    }
  }
  return { shapes, failed }
}

export async function gatherProposalContext(input: GatherInput): Promise<ProposalContext> {
  const fetchImpl = input.fetchImpl ?? fetch
  const notes: string[] = []
  const ev = input.events.find((e) => e.id === input.eventId)
  if (!ev) throw new Error(`イベント ${input.eventId} の日程が無い`)
  let shapes = input.shapes ? [...input.shapes] : []
  if (!input.shapes) {
    const got = await fetchShapes(input, ev, fetchImpl)
    shapes = got.shapes
    if (got.failed > 0) notes.push(`過去の回の形のうち ${got.failed} 回ぶんが取れなかった`)
  }
  const base: ProposalContext = { events: input.events, shapes, exclude: input.exclude, histories: new Map(), bannerCh: null, bonusFour: null, notes }
  // 推移: 当の回と、比べる直近の回
  const ids = [...pastPool(base, ev).slice(-RECENT_EVENTS).map((e) => e.id), ev.id]
  const histories = new Map<number, HistorySample[]>()
  for (const id of ids) {
    try {
      const rows = parseHistoryRows(await getJson(`${input.api}/v1/border/events/${id}/history`, fetchImpl))
      if (rows.length > 0) histories.set(id, rows)
      else notes.push(`${id} の推移が空だった`)
    } catch (err) {
      notes.push(`${id} の推移が取れなかった（${msg(err)}）`)
    }
  }
  let bonuses: unknown = null
  try {
    bonuses = readLocal('../../public/CardDatas/bonuses.json')
  } catch (err) {
    notes.push(`サイトの配信データ（bonuses.json）が読めなかった（${msg(err)}）`)
  }
  let bonusFour: number[] | null = null
  try {
    bonusFour = bonuses == null ? null : bonusFourOf(bonuses, readLocal('../../public/CardDatas/cards.json'), ev.id)
    if (bonuses != null && bonusFour == null) notes.push('サイトの配信データにこの回のイベントボーナスのカードが無い')
  } catch (err) {
    notes.push(`サイトの配信データ（cards.json）が読めなかった（${msg(err)}）`)
  }
  let bannerCh: number | null = null
  try {
    bannerCh = bonuses == null ? null : bannerChOf(await getJson(EVENT_STORIES, fetchImpl), bonuses, ev.id)
    if (bonuses != null && bannerCh == null) notes.push('マスタの eventStories.json にこの回のバナーが無い')
  } catch (err) {
    notes.push(`マスタの eventStories.json が取れなかった（${msg(err)}）`)
  }
  const mine = shapes.filter((s) => s.eventId === ev.id).length
  if (mine < RANKS.length) notes.push(`この回の形は ${mine}/${RANKS.length} 順位ぶん`)
  return { ...base, histories, bannerCh, bonusFour }
}
