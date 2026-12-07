/**
 * ④ 改善案に渡す追加の材料（純粋関数）。取得は proposal-sources.ts、呼ぶのは border-insight-run.ts。
 *
 * 2026-12-07 Nori「材料は厚くしてください」。それまでの入力は答え合わせの数字だけ（約 1,600 トークン）で、
 * 改善案を書く側が外れの理由を自分で考える材料が無かった。
 * ★ 数字はここで計算して渡す（モデルに計算させない）。欠測は欠測と書く
 * ★ 比べる相手（過去の回）から、当の回・みんなでライブ停止中の回・テストの回を抜く。相手の範囲と回数は文に書く
 * ★ 節ごとに失敗を受け止める（1 節が作れなくても、ほかの節と改善案は出す）
 * ★ これから始まる回の日程は書かない（出力は公開の Issue になる）
 * ★ 一言解説（X に出る）の入力（insight.ts の insightUser・reportFacts）は変えない
 */
import { RANKS, durationHours, eventEndMs, interpGrid, median, type EventMeta, type HistoryEvent as FitHistory, type Shape } from '../../workers/border/src/model.ts'
import { HOLIDAY_WEIGHT, holidayRatio } from '../../workers/border/src/fit.ts'
import { JP_HOLIDAYS, isOffAt, offFraction } from '../../workers/border/src/holidays.ts'
import { historyMeta, isTestEvent } from '../../workers/border/src/history.ts'
import { formatMan } from '../../workers/border/src/posts.ts'

const HOUR = 3_600_000
const DAY = 86_400_000
const JST = 9 * HOUR

/** 公開の推移（/v1/border/events/{id}/history）の1行。予測は Worker がその時に出したもの（その時の版） */
export interface HistorySample {
  /** 取得した時刻（epoch ミリ秒） */
  at: number
  progress: number
  ranks: ReadonlyMap<number, { current: number; predicted: number | null; low: number | null; high: number | null; visible: boolean }>
}

export interface ProposalContext {
  /** マスタの日程（全イベント） */
  events: readonly EventMeta[]
  /** 終わった回の形（当の回を含む） */
  shapes: readonly Shape[]
  /** 学習から外す回（みんなでライブ停止中の回。special.ts の SOLO_ONLY_EVENTS） */
  exclude: readonly number[]
  /** 推移。取れなかった回は入っていない */
  histories: ReadonlyMap<number, readonly HistorySample[]>
  /** バナーキャラ（キャラの番号）。取れなければ null */
  bannerCh: number | null
  /** イベントボーナスの★4 のキャラの番号。取れなければ null */
  bonusFour: number[] | null
  /** 取得で起きたこと（取れなかった材料など）。そのまま材料の頭に書く */
  notes: string[]
}

// ---------------------------------------------------------------------------
// 小さな道具
// ---------------------------------------------------------------------------

const pct = (x: number | null, d = 1) => (x == null || !Number.isFinite(x) ? '欠測' : `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x * 100).toFixed(d)}%`)
const share = (x: number | null) => (x == null ? '欠測' : `${(x * 100).toFixed(1)}%`)
/** 割合の差（ポイント）。0.32 → 「+32.0 ポイント」 */
const pts = (x: number | null) => (x == null || !Number.isFinite(x) ? '欠測' : `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x * 100).toFixed(1)} ポイント`)
const ratio = (x: number | null) => (x == null || !Number.isFinite(x) ? '欠測' : x.toFixed(2))
const WEEK = ['日', '月', '火', '水', '木', '金', '土']
const dayNo = (ms: number) => Math.floor((ms + JST) / DAY)
const HOLIDAY_SET = new Set(JP_HOLIDAYS)
const ymd = (ms: number) => new Date(ms + JST).toISOString().slice(0, 10)

/** JST の「2026-11-30(日) 15:00」 */
export function jstLabel(ms: number): string {
  const d = new Date(ms + JST)
  return `${d.toISOString().slice(0, 10)}(${WEEK[d.getUTCDay()]}) ${d.toISOString().slice(11, 16)}`
}

/**
 * キャラの名前（配信データの ch → 名前）とユニットの名前。サイトの src/pages/deck/lib/characters.ts と同じ中身で、
 * 突き合わせは proposal-material.test.ts。サイトのファイルを直接 import しないのは、解析ジョブ（npm ci なしの素の Node）が
 * サイト側の書き方の変更（拡張子なしの値の import など）で、日程の取り込みごと読み込めなくなるのを避けるため
 */
export const CHARACTER_NAMES: Readonly<Record<number, string>> = {
  1: '星乃一歌', 2: '天馬咲希', 3: '望月穂波', 4: '日野森志歩',
  5: '花里みのり', 6: '桐谷遥', 7: '桃井愛莉', 8: '日野森雫',
  9: '小豆沢こはね', 10: '白石杏', 11: '東雲彰人', 12: '青柳冬弥',
  13: '天馬司', 14: '鳳えむ', 15: '草薙寧々', 16: '神代類',
  17: '宵崎奏', 18: '朝比奈まふゆ', 19: '東雲絵名', 20: '暁山瑞希',
  21: '初音ミク', 22: '鏡音リン', 23: '鏡音レン', 24: '巡音ルカ', 25: 'MEIKO', 26: 'KAITO',
}
export const UNIT_NAME: Readonly<Record<string, string>> = {
  light_sound: 'Leo/need',
  idol: 'MORE MORE JUMP!',
  street: 'Vivid BAD SQUAD',
  theme_park: 'ワンダーランズ×ショウタイム',
  school_refusal: '25時、ナイトコードで。',
  piapro: 'VIRTUAL SINGER',
}

const charName = (ch: number) => CHARACTER_NAMES[ch] ?? `キャラ ${ch}`
const unitName = (u: string) => (u === 'none' ? '混合' : (UNIT_NAME[u] ?? u))

/** 長さ（時間）。開始から終了（集計の終わり + 1 分）まで */
const spanHours = (e: Pick<EventMeta, 'startAt' | 'aggregateAt'>) => (eventEndMs(e) - e.startAt) / HOUR

/** 形の、開始から h 時間の経過率。終了を越えれば null */
export function progressOfHours(e: Pick<EventMeta, 'startAt' | 'aggregateAt'>, h: number): number | null {
  const p = h / spanHours(e)
  return p > 0 && p <= 1 ? p : null
}

const shareAt = (s: Shape | undefined, p: number | null) => (s == null || p == null ? null : interpGrid(s.share, p))
/** 開始から h 時間の累積（share × 終値）。欠測は null */
export function cumulativeAtHours(s: Shape | undefined, e: EventMeta, h: number | 'final'): number | null {
  if (!s) return null
  if (h === 'final') return s.final
  const v = shareAt(s, progressOfHours(e, h))
  return v == null ? null : v * s.final
}

/** xs のうち v より小さいものの数 */
const below = (xs: readonly number[], v: number) => xs.filter((x) => x < v).length

interface Indexed {
  byEvent: Map<number, Map<number, Shape>>
  meta: Map<number, EventMeta>
}

function index(ctx: ProposalContext): Indexed {
  const byEvent = new Map<number, Map<number, Shape>>()
  for (const s of ctx.shapes) {
    const m = byEvent.get(s.eventId) ?? new Map<number, Shape>()
    m.set(s.rank, s)
    byEvent.set(s.eventId, m)
  }
  return { byEvent, meta: new Map(ctx.events.map((e) => [e.id, e])) }
}

/**
 * 比べる相手: 当の回の開始前に終わったマラソン（Memories を含む）で、形のある回。
 * みんなでライブ停止中の回とテストの回は抜く（学習と同じ）。開始の早い順
 */
export function pastPool(ctx: ProposalContext, ev: EventMeta, ix: Indexed = index(ctx)): EventMeta[] {
  const skip = new Set(ctx.exclude)
  return ctx.events
    .filter((e) => e.eventType === 'marathon' && e.aggregateAt < ev.startAt && ix.byEvent.has(e.id) && !skip.has(e.id) && !isTestEvent(e))
    .sort((a, b) => a.startAt - b.startAt)
}

// ---------------------------------------------------------------------------
// 1. 伸び方の形
// ---------------------------------------------------------------------------

export interface Checkpoint {
  label: string
  p: number
  hours: number
}

/** 形を比べる時点: 開始 24・48 時間と、経過 10・25・50・75・90%。近すぎる点（経過 2% 以内）は時間の側を残す */
export function shapeCheckpoints(e: Pick<EventMeta, 'startAt' | 'aggregateAt'>): Checkpoint[] {
  const span = spanHours(e)
  const out: Checkpoint[] = []
  for (const h of [24, 48]) {
    const p = progressOfHours(e, h)
    if (p != null && p < 0.95) out.push({ label: `開始${h}時間`, p, hours: h })
  }
  for (const p of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    if (out.some((c) => Math.abs(c.p - p) < 0.02)) continue
    out.push({ label: `経過${Math.round(p * 100)}%`, p, hours: p * span })
  }
  return out.sort((a, b) => a.p - b.p)
}

/** 推移のうち、時刻 t 以後の最初の行。maxLateMs より後なら null（止まっていた回など） */
export function sampleAtOrAfter(rows: readonly HistorySample[] | undefined, t: number, maxLateMs = 3 * HOUR): HistorySample | null {
  if (!rows) return null
  const r = rows.find((x) => x.at >= t)
  return r && r.at - t <= maxLateMs ? r : null
}

/** 本番の予測が使った表の値（current ÷ predicted） */
function usedShare(row: HistorySample | null, rank: number): number | null {
  const x = row?.ranks.get(rank)
  return x && x.predicted != null && x.predicted > 0 ? x.current / x.predicted : null
}

/**
 * 形を比べる相手。同じ長さが 3 回以上あればそれだけ。足りなければ、3 回以上ある長さのうちいちばん近い長さ（同じ近さなら短いほう）の回も足す
 * （本番が前例の少ない長さで近い長さの表を借りるのと同じ向き）
 */
export function shapePeers(pool: readonly EventMeta[], dur: number): { events: EventMeta[]; label: string } {
  const same = pool.filter((e) => durationHours(e) === dur)
  const head = `同じ長さ（${dur}時間）で、この回の開始前に終わったマラソン ${same.length} 回`
  if (same.length >= 3) return { events: same, label: head }
  const counts = new Map<number, number>()
  for (const e of pool) counts.set(durationHours(e), (counts.get(durationHours(e)) ?? 0) + 1)
  const known = [...counts].filter(([, n]) => n >= 3).map(([d]) => d)
  const near = known.sort((a, b) => Math.abs(a - dur) - Math.abs(b - dur) || a - b)[0]
  if (near == null) return { events: same, label: head }
  const extra = pool.filter((e) => durationHours(e) === near)
  return {
    events: [...same, ...extra].sort((a, b) => a.startAt - b.startAt),
    label: `${head}と、3 回以上ある長さのうちいちばん近い ${near}時間の ${extra.length} 回（長さの違う回を経過率でそろえて比べているので、序盤の比は長さの違いの分もずれる）`,
  }
}

export function shapeSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const ix = index(ctx)
  const mine = ix.byEvent.get(ev.id)
  if (!mine) return ['この回の形が無い（欠測）']
  const { events: same, label } = shapePeers(pastPool(ctx, ev, ix), durationHours(ev))
  const cps = shapeCheckpoints(ev)
  const hist = ctx.histories.get(ev.id)
  const out = [
    `比べる相手: ${label}（${same.map((e) => e.id).join('・') || 'なし'}）。`,
    '「この回」は開始から各時点までの累積 ÷ 終値。「比」は この回 ÷ 中央値 − 1（マイナス＝中央値より後半寄り。中央値の表だけで当てたときの誤差と同じ）。',
    '「より少ない回」は、過去のうちこの回より累積の割合が小さい（もっと後半寄りの）回の数。「本番の表」は、その時点に本番の予測が実際に使ったシェア（推移の いま ÷ 予測。王者の表・率モデル・暦・序盤の差し替えを混ぜた後の値）。',
  ]
  for (const rank of RANKS) {
    const s = mine.get(rank)
    if (!s) {
      out.push('', `### ${rank}位: 形が無い（欠測）`)
      continue
    }
    out.push('', `### ${rank}位（終値 ${formatMan(s.final)}）`, '| 時点 | この回 | 過去の中央値 | 比 | より少ない回 | 本番の表 |', '|---|---|---|---|---|---|')
    for (const c of cps) {
      const v = shareAt(s, c.p)
      const past = same.map((e) => shareAt(ix.byEvent.get(e.id)?.get(rank), c.p)).filter((x): x is number => x != null)
      const med = median(past)
      const used = usedShare(sampleAtOrAfter(hist, ev.startAt + c.hours * HOUR), rank)
      const cmp = v != null && med != null ? v / med - 1 : null
      const fewer = v == null || past.length === 0 ? '欠測' : `${below(past, v)}/${past.length}`
      const when = c.label.startsWith('経過') ? c.label : `${c.label}（経過${(c.p * 100).toFixed(1)}%）`
      out.push(`| ${when} | ${share(v)} | ${share(med)} | ${pct(cmp)} | ${fewer} | ${share(used)} |`)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 2. 上位層の厚み
// ---------------------------------------------------------------------------

export const LAYER_PAIRS: readonly (readonly [number, number])[] = [
  [50, 100],
  [100, 200],
  [200, 500],
  [500, 1000],
  [1000, 2000],
  [100, 1000],
]

/** 順位 a の累積 ÷ 順位 b の累積（開始から h 時間、または終値） */
export function layerRatio(shapes: ReadonlyMap<number, Shape> | undefined, e: EventMeta, a: number, b: number, h: number | 'final'): number | null {
  const x = cumulativeAtHours(shapes?.get(a), e, h)
  const y = cumulativeAtHours(shapes?.get(b), e, h)
  return x != null && y != null && y > 0 ? x / y : null
}

/** 開き方: 終値の比 ÷ 開始24時間の比（1 より大きいほど、24時間の後に上の順位が引き離した） */
export function layerSpread(shapes: ReadonlyMap<number, Shape> | undefined, e: EventMeta, a: number, b: number): number | null {
  const f = layerRatio(shapes, e, a, b, 'final')
  const d = layerRatio(shapes, e, a, b, 24)
  return f != null && d != null && d > 0 ? f / d : null
}

export function layerSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const ix = index(ctx)
  const mine = ix.byEvent.get(ev.id)
  if (!mine) return ['この回の形が無い（欠測）']
  const pool = pastPool(ctx, ev, ix)
  const recent = pool.slice(-8)
  const out = [
    `比べる相手: この回の開始前に終わったマラソン ${pool.length} 回（${pool[0]?.id ?? '-'}〜${pool[pool.length - 1]?.id ?? '-'}、長さを問わない）と、そのうち直近 8 回（${recent.map((e) => e.id).join('・')}）。`,
    '開始24・48時間は経過時間でそろえた累積の比（経過率でそろえていない）。「順位」は、この回を入れて大きい順に何番目か。',
    '| 比 | 時点 | この回 | 直近8回の中央値 | 過去全体の中央値 | 過去の最大（回） | 順位 |',
    '|---|---|---|---|---|---|---|',
  ]
  for (const [a, b] of LAYER_PAIRS) {
    const measures: { when: string; of: (m: ReadonlyMap<number, Shape> | undefined, e: EventMeta) => number | null }[] = [
      ...([24, 48, 'final'] as const).map((h) => ({ when: h === 'final' ? '終値' : `開始${h}時間`, of: (m: ReadonlyMap<number, Shape> | undefined, e: EventMeta) => layerRatio(m, e, a, b, h) })),
      { when: '開き方（終値の比÷24時間の比）', of: (m, e) => layerSpread(m, e, a, b) },
    ]
    for (const { when, of } of measures) {
      const v = of(mine, ev)
      const all = pool.map((e) => ({ id: e.id, r: of(ix.byEvent.get(e.id), e) })).filter((x): x is { id: number; r: number } => x.r != null)
      const rec = recent.map((e) => of(ix.byEvent.get(e.id), e)).filter((x): x is number => x != null)
      const max = all.reduce<{ id: number; r: number } | null>((m, x) => (m == null || x.r > m.r ? x : m), null)
      const place = v == null ? '欠測' : `${all.filter((x) => x.r > v).length + 1}/${all.length + 1}`
      out.push(`| ${a}位÷${b}位 | ${when} | ${ratio(v)} | ${ratio(median(rec))} | ${ratio(median(all.map((x) => x.r)))} | ${max ? `${ratio(max.r)}（${max.id}）` : '欠測'} | ${place} |`)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 3. 暦
// ---------------------------------------------------------------------------

/** 期間中の休みの日（JST の暦日。土日・祝日） */
export function offDays(e: Pick<EventMeta, 'startAt' | 'aggregateAt'>): string[] {
  const out: string[] = []
  for (let d = dayNo(e.startAt); d <= dayNo(e.aggregateAt); d++) {
    const ms = d * DAY - JST + 12 * HOUR
    if (!isOffAt(ms)) continue
    const date = ymd(ms)
    const dow = WEEK[new Date(ms + JST).getUTCDay()]
    out.push(`${date.slice(5).replace('-', '/')}(${dow}${HOLIDAY_SET.has(date) ? '・祝' : ''})`)
  }
  return out
}

/** 休みの日の時間の割合: 開始〜24時間・24時間〜終了・最後の24時間 */
export function offSplit(e: Pick<EventMeta, 'startAt' | 'aggregateAt'>): { first24: number; after24: number; last24: number } {
  const end = eventEndMs(e)
  const cut = Math.min(end, e.startAt + 24 * HOUR)
  return {
    first24: offFraction(e.startAt, cut),
    after24: offFraction(cut, end),
    last24: offFraction(Math.max(e.startAt, end - 24 * HOUR), end),
  }
}

export function calendarSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const days = offDays(ev)
  const sp = offSplit(ev)
  const diff = sp.after24 - sp.first24
  const dur = durationHours(ev)
  const pool = pastPool(ctx, ev)
  const diffs = (xs: readonly EventMeta[]) => xs.map((e) => offSplit(e)).map((x) => x.after24 - x.first24)
  const same = diffs(pool.filter((e) => durationHours(e) === dur))
  const all = diffs(pool)
  const endOff = isOffAt(ev.aggregateAt)
  return [
    `開始 ${jstLabel(ev.startAt)}・集計の終わり ${jstLabel(ev.aggregateAt)}（JST）。終わる日は${endOff ? '休みの日' : '平日'}。`,
    `期間中の休みの日（土日・祝日）: ${days.join('・') || 'なし'}`,
    `休みの時間の割合: 開始〜24時間 ${share(sp.first24)}・24時間〜終了 ${share(sp.after24)}・最後の24時間 ${share(sp.last24)}。`,
    `「24時間〜終了」−「開始〜24時間」= ${pts(diff)}。同じ長さの過去 ${same.length} 回の中央値 ${pts(median(same))}（この回より小さい回 ${below(same, diff)}）、長さを問わない過去 ${all.length} 回の中央値 ${pts(median(all))}（この回より小さい回 ${below(all, diff)}）。`,
    ...holidayLines(ctx, ev),
  ]
}

/** 本番の作り（fit.ts の holidayRatio）で計算し直した、この回の暦の倍率 r^0.5 */
function holidayLines(ctx: ProposalContext, ev: EventMeta): string[] {
  const ix = index(ctx)
  const history: FitHistory[] = pastPool(ctx, ev, ix).map((meta) => ({ meta, shapes: ix.byEvent.get(meta.id) as Map<number, Shape> }))
  const cps = shapeCheckpoints(ev)
  const lines = [
    '',
    `暦の倍率（表に掛けた r^${HOLIDAY_WEIGHT}。1 より大きいと表が大きくなり予測は下がる）。本番の作り（fit.ts の holidayRatio）で、この回の開始前に終わった回から計算し直した値。開催中の版に実際に入っていたかは版による。本番は序盤の差し替え（経過 20・30・40% のどれかより前。順位ごとに選ぶ）の部分には掛けないので、その区間の値は本番の予測に入っていない:`,
    `| 順位 | ${cps.map((c) => c.label).join(' | ')} |`,
    `|---|${cps.map(() => '---').join('|')}|`,
  ]
  for (const rank of RANKS) {
    const r = holidayRatio(history, rank, ev)
    const cells = cps.map((c) => {
      const v = r ? interpGrid(r, c.p) : null
      return v == null || !(v > 0) ? '欠測' : `×${(v ** HOLIDAY_WEIGHT).toFixed(3)}`
    })
    lines.push(`| ${rank}位 | ${cells.join(' | ')} |`)
  }
  return lines
}

// ---------------------------------------------------------------------------
// 4. 回の特徴
// ---------------------------------------------------------------------------

export function featureSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const meta = historyMeta({ id: ev.id, name: ev.name, eventType: ev.eventType, unit: ev.unit, assetbundleName: ev.asset ?? undefined, startAt: ev.startAt, aggregateAt: ev.aggregateAt })
  const unit = meta?.unit ?? ev.unit
  const dur = durationHours(ev)
  const pool = pastPool(ctx, ev)
  const sameDur = pool.filter((e) => durationHours(e) === dur)
  const sameUnit = pool.filter((e) => (historyMeta({ ...e, assetbundleName: e.asset ?? undefined })?.unit ?? e.unit) === unit)
  const lastUnit = sameUnit[sameUnit.length - 1]
  const banner = ctx.bannerCh == null ? '取れなかった' : charName(ctx.bannerCh)
  const four = ctx.bonusFour == null ? '取れなかった' : ctx.bonusFour.length === 0 ? 'なし' : ctx.bonusFour.map(charName).join('・')
  return [
    `種別: ${meta?.typeLabel ?? ev.eventType}・ユニット: ${unitName(unit)}・素材名: ${ev.asset ?? '不明'}・長さ: ${dur}時間`,
    `同じ長さの過去の回（学習に入る回）: ${sameDur.length} 回${sameDur.length < 3 ? '（3 回未満。本番は自分の長さの表を持たない。1〜2 回なら thin の表〈参考値〉。0 回なら、最短より短い・最長より長い長さは端の長さの表を借り〈参考値〉、その間の長さは全マラソンの表〈参考値にならない〉。日程のわかっている回は、借りた表に率モデルの表を混ぜる）' : ''}`,
    `同じユニットの直近の回: ${lastUnit ? `${lastUnit.id} ${lastUnit.name}（${Math.round((ev.startAt - lastUnit.startAt) / DAY)}日前に開始）` : 'なし'}`,
    `バナーキャラ: ${banner}`,
    `イベントボーナスの★4（新しいカード）のキャラ: ${four}。ガチャのピックアップか・限定かは材料に入れていない（重いマスタが要るため）`,
  ]
}

// ---------------------------------------------------------------------------
// 5. 予測の推移
// ---------------------------------------------------------------------------

/** 推移の時点: 開始 24・48 時間、経過 30・70・95%（答え合わせの事実にある 50%・85% は除く）。近すぎる点は時間の側を残す */
export function trendCheckpoints(e: EventMeta): { label: string; t: number }[] {
  const span = spanHours(e)
  const out: { label: string; t: number; p: number }[] = []
  for (const h of [24, 48]) {
    const p = progressOfHours(e, h)
    if (p != null && p < 0.9) out.push({ label: `開始${h}時間`, t: e.startAt + h * HOUR, p })
  }
  for (const p of [0.3, 0.7, 0.95]) {
    if (out.some((c) => Math.abs(c.p - p) < 0.03)) continue
    out.push({ label: `経過${Math.round(p * 100)}%`, t: e.startAt + p * span * HOUR, p })
  }
  return out.sort((a, b) => a.t - b.t).map(({ label, t }) => ({ label, t }))
}

/** 帯の外に出ていた連続区間（表に出した点だけ）。side: 'low' は終値が帯の上限より上（予測が低すぎ） */
export interface BandMiss {
  from: number
  to: number
  n: number
  side: 'low' | 'high'
}

export function bandMisses(rows: readonly HistorySample[], rank: number, final: number): BandMiss[] {
  const out: BandMiss[] = []
  // 直前の表に出した点が帯の外で、同じ向きだったか（帯の中の点を挟んだら区間を分ける）
  let open = false
  for (const r of rows) {
    const x = r.ranks.get(rank)
    if (!x || !x.visible || x.low == null || x.high == null) continue
    const side = final > x.high ? 'low' : final < x.low ? 'high' : null
    const last = out[out.length - 1]
    if (side && open && last && last.side === side) out[out.length - 1] = { ...last, to: r.progress, n: last.n + 1 }
    else if (side) out.push({ from: r.progress, to: r.progress, n: 1, side })
    open = side != null
  }
  return out
}

/** 「経過14%」か「経過14〜17%」 */
const progressRange = (a: number, b: number) => {
  const x = (a * 100).toFixed(0)
  const y = (b * 100).toFixed(0)
  return x === y ? `経過${x}%` : `経過${x}〜${y}%`
}

export function trendSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const rows = ctx.histories.get(ev.id)
  if (!rows || rows.length === 0) return ['この回の推移が取れなかった（欠測）']
  const mine = index(ctx).byEvent.get(ev.id)
  const cps = trendCheckpoints(ev)
  const out = ['予測は Worker がその時に出した値（その時の版）。誤差 = 予測 ÷ 終値 − 1。「表に出さず」は帯が無い・広すぎるなどで画面に出さなかった予測。']
  for (const rank of RANKS) {
    const final = mine?.get(rank)?.final
    if (final == null) {
      out.push(`- ${rank}位: 終値が無い（欠測）`)
      continue
    }
    const cells = cps.map((c) => {
      const x = sampleAtOrAfter(rows, c.t)?.ranks.get(rank)
      if (!x || x.predicted == null) return `${c.label} 欠測`
      const band = x.low == null || x.high == null ? '帯なし' : `帯 ${formatMan(x.low)}〜${formatMan(x.high)}${final > x.high ? '・終値は帯の上' : final < x.low ? '・終値は帯の下' : ''}`
      return `${c.label} ${formatMan(x.predicted)}（誤差 ${pct(x.predicted / final - 1)}、${band}${x.visible ? '' : '、表に出さず'}）`
    })
    const misses = bandMisses(rows, rank, final)
    const visible = rows.filter((r) => r.ranks.get(rank)?.visible).length
    const missText =
      misses.length === 0
        ? 'なし'
        : misses.map((m) => `${progressRange(m.from, m.to)}（${m.n}点、${m.side === 'low' ? '予測が低すぎ' : '予測が高すぎ'}）`).join('・')
    out.push(`- ${rank}位（終値 ${formatMan(final)}）: ${cells.join('、')}`, `  - 表に出した ${visible} 点のうち帯の外: ${missText}`)
  }
  return out
}

// ---------------------------------------------------------------------------
// 6. 最近の回との比較
// ---------------------------------------------------------------------------

export const RECENT_EVENTS = 6

/** 推移から、開始 24・48 時間と経過 50・85% の予測の誤差 */
export function earlyErrors(rows: readonly HistorySample[] | undefined, shapes: ReadonlyMap<number, Shape> | undefined, e: EventMeta, rank: number): (number | null)[] {
  const final = shapes?.get(rank)?.final
  const span = spanHours(e)
  const times = [24, 48].map((h) => e.startAt + h * HOUR).concat([0.5, 0.85].map((p) => e.startAt + p * span * HOUR))
  return times.map((t) => {
    const x = sampleAtOrAfter(rows, t)?.ranks.get(rank)
    return final == null || !x || x.predicted == null ? null : x.predicted / final - 1
  })
}

export function recentSection(ctx: ProposalContext, ev: EventMeta): string[] {
  const ix = index(ctx)
  const recent = pastPool(ctx, ev, ix).slice(-RECENT_EVENTS)
  const out = [
    `この回と、この回の前に終わったマラソンの直近 ${recent.length} 回（みんなでライブ停止中の回 ${ctx.exclude.join('・') || 'なし'} は除く）。`,
    '各順位の「開始24時間 / 48時間 / 経過50% / 85%」の予測の誤差（予測 ÷ 終値 − 1、その時に出した予測。版は回ごとに違う）。',
  ]
  for (const e of [...recent, ev]) {
    const rows = ctx.histories.get(e.id)
    const head = `${e.id === ev.id ? '【この回】' : ''}${e.id} ${e.name}（${durationHours(e)}時間・${unitName(historyMeta({ ...e, assetbundleName: e.asset ?? undefined })?.unit ?? e.unit)}）`
    if (!rows) {
      out.push(`- ${head}: 推移が取れなかった（欠測）`)
      continue
    }
    const cells = RANKS.map((rank) => `${rank}位 ${earlyErrors(rows, ix.byEvent.get(e.id), e, rank).map((x) => pct(x)).join(' / ')}`)
    out.push(`- ${head}: ${cells.join('、')}`)
  }
  return out
}

// ---------------------------------------------------------------------------
// まとめ
// ---------------------------------------------------------------------------

export const MATERIAL_SECTIONS: readonly { title: string; build: (ctx: ProposalContext, ev: EventMeta) => string[] }[] = [
  { title: '回の特徴', build: featureSection },
  { title: '伸び方の形（この回と、同じ長さの過去の回）', build: shapeSection },
  { title: '上位層の厚み（順位どうしの累積の比）', build: layerSection },
  { title: '暦', build: calendarSection },
  { title: 'この回の予測の推移', build: trendSection },
  { title: '最近の回の予測の誤差', build: recentSection },
]

/**
 * 追加の材料を組み立てる。節ごとに失敗を受け止め、その節だけ「作れなかった」と書く。
 * 返り値の sections は、ログに出す節の名前と字数（本文はログに出さない）
 */
export function buildMaterial(ctx: ProposalContext, eventId: number): { text: string; sections: { title: string; chars: number; ok: boolean }[] } {
  const ev = ctx.events.find((e) => e.id === eventId)
  if (!ev) return { text: `# 追加の材料\nこの回（${eventId}）の日程が無いので作れなかった。`, sections: [] }
  const parts: string[] = ['# 追加の材料（解析ジョブが計算した数字）']
  if (ctx.notes.length > 0) parts.push('取れなかったもの:', ...ctx.notes.map((n) => `- ${n}`))
  const sections: { title: string; chars: number; ok: boolean }[] = []
  for (const s of MATERIAL_SECTIONS) {
    let body: string[]
    let ok = true
    try {
      body = s.build(ctx, ev)
    } catch (err) {
      ok = false
      body = [`（この節は作れなかった: ${err instanceof Error ? err.message : String(err)}）`]
    }
    const text = [`\n## ${s.title}`, ...body].join('\n')
    sections.push({ title: s.title, chars: [...text].length, ok })
    parts.push(text)
  }
  return { text: parts.join('\n'), sections }
}
