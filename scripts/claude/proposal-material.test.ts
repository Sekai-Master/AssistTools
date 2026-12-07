import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelSummary } from '../../workers/border/src/fit.ts'
import { GRID, RANKS, type EventMeta, type Shape } from '../../workers/border/src/model.ts'
import type { Report } from '../border/report.ts'
import { addInsights } from './border-insight-run.ts'
import { insightUser, proposalUser } from './insight.ts'
import {
  CHARACTER_NAMES,
  UNIT_NAME,
  bandMisses,
  buildMaterial,
  calendarSection,
  recentSection,
  cumulativeAtHours,
  earlyErrors,
  layerRatio,
  layerSpread,
  offDays,
  offSplit,
  pastPool,
  sampleAtOrAfter,
  shapeCheckpoints,
  shapePeers,
  type HistorySample,
  type ProposalContext,
} from './proposal-material.ts'
import { CHARACTERS, UNIT_NAME as SITE_UNIT_NAME } from '../../src/pages/deck/lib/characters.ts'
import { bannerChOf, bonusFourOf, parseHistoryRows } from './proposal-sources.ts'

const H = 3_600_000
/** JST の日時（epoch ミリ秒） */
const jst = (y: number, m: number, d: number, h = 15) => Date.UTC(y, m - 1, d, h - 9)

function ev(id: number, startAt: number, hours: number, over: Partial<EventMeta> = {}): EventMeta {
  return { id, name: `e${id}`, eventType: 'marathon', unit: 'street', startAt, aggregateAt: startAt + hours * H - 1000, asset: null, ...over }
}

/** share(p) = p^k の形。k が大きいほど後半寄り */
function shape(eventId: number, rank: number, final: number, k = 1.3): Shape {
  return { eventId, rank, final, share: GRID.map((p) => p ** k) }
}

function ctxOf(events: EventMeta[], shapes: Shape[], over: Partial<ProposalContext> = {}): ProposalContext {
  return { events, shapes, exclude: [], histories: new Map(), bannerCh: null, bonusFour: null, notes: [], ...over }
}

/** 6 順位の形をそろえて作る */
const allRanks = (id: number, k: number, scale = 1) => RANKS.map((r) => shape(id, r, (100_000_000 / r) * scale, k))

describe('形を比べる時点', () => {
  it('174時間の回は 24・48時間と経過 10〜90% を並べる', () => {
    const cps = shapeCheckpoints(ev(1, jst(2026, 11, 11), 174))
    expect(cps.map((c) => c.label)).toEqual(['経過10%', '開始24時間', '経過25%', '開始48時間', '経過50%', '経過75%', '経過90%'])
  })

  it('222時間の回は、24時間（経過 10.8%）に近い経過 10% を時間の側にまとめる', () => {
    const cps = shapeCheckpoints(ev(1, jst(2026, 11, 30), 222))
    expect(cps.map((c) => c.label)).toEqual(['開始24時間', '開始48時間', '経過25%', '経過50%', '経過75%', '経過90%'])
  })

  it('48時間が経過 50% に近い短い回（102時間）では、経過 50% を時間の側にまとめる', () => {
    const labels = shapeCheckpoints(ev(1, jst(2026, 11, 20), 96)).map((c) => c.label)
    expect(labels).toContain('開始48時間')
    expect(labels).not.toContain('経過50%')
  })
})

describe('上位層の厚み', () => {
  it('順位どうしの累積の比を、開始からの時間と終値で出す', () => {
    const e = ev(10, jst(2026, 11, 1), 100)
    const m = new Map<number, Shape>([
      [1000, { eventId: 10, rank: 1000, final: 3000, share: GRID.map((p) => p) }],
      [2000, { eventId: 10, rank: 2000, final: 1000, share: GRID.map((p) => p) }],
    ])
    expect(layerRatio(m, e, 1000, 2000, 'final')).toBeCloseTo(3)
    // share が同じ形なら時点によらず終値の比
    expect(layerRatio(m, e, 1000, 2000, 24)).toBeCloseTo(3)
    // 24時間 ÷ 長さ 100時間（＋1分）の経過率での累積
    expect(cumulativeAtHours(m.get(1000), e, 24)).toBeCloseTo((3000 * 24) / (100 + 1 / 60), 0)
  })

  it('開き方は 終値の比 ÷ 24時間の比', () => {
    const e = ev(10, jst(2026, 11, 1), 100)
    // 1000位は後半寄り（p^2）、2000位は直線: 24時間の比は 3 × p、終値の比は 3
    const p24 = 24 / (100 + 1 / 60)
    const m = new Map<number, Shape>([
      [1000, { eventId: 10, rank: 1000, final: 3000, share: GRID.map((p) => p * p) }],
      [2000, { eventId: 10, rank: 2000, final: 1000, share: GRID.map((p) => p) }],
    ])
    expect(layerSpread(m, e, 1000, 2000)).toBeCloseTo(1 / p24, 1)
  })

  it('終了より後の時間は欠測', () => {
    const e = ev(10, jst(2026, 11, 1), 30)
    expect(cumulativeAtHours(shape(10, 1000, 100), e, 48)).toBeNull()
  })
})

describe('暦', () => {
  // 2026-11-20(金) 15:00 〜 11-24(火) 20:59。11/23 は勤労感謝の日（月）
  const e = ev(1, jst(2026, 11, 20), 102)
  it('期間中の休みの日を土日・祝日の印つきで並べる', () => {
    expect(offDays(e)).toEqual(['11/21(土)', '11/22(日)', '11/23(月・祝)'])
  })
  it('開始〜24時間・24時間〜終了・最後の24時間の休みの割合', () => {
    const sp = offSplit(e)
    // 11/20 15:00〜11/21 15:00 のうち、11/21 0:00〜15:00 が休み
    expect(sp.first24).toBeCloseTo(15 / 24)
    // 最後の24時間（11/23 21:00〜11/24 21:00）のうち、11/23 の 3 時間が休み
    expect(sp.last24).toBeCloseTo(3 / 24, 2)
    // 24時間〜終了（11/21 15:00〜11/24 21:00、78時間）のうち休みは 9＋24＋24 時間
    expect(sp.after24).toBeCloseTo(57 / 78, 2)
  })
  it('「24時間〜終了」−「開始〜24時間」の向き（後ろに休みが多い回は +）', () => {
    // 11/16(月) 15:00 開始の 150 時間: 最初の 24 時間は平日、後ろに土日がある
    const later = ev(2, jst(2026, 11, 16), 150)
    const text = calendarSection(ctxOf([later], []), later).join('\n')
    expect(text).toMatch(/「24時間〜終了」−「開始〜24時間」= \+\d/)
    // 11/28(土) 0:00 開始の 72 時間: 最初の 24 時間は全部休み、後ろは日曜と平日の月曜で半分 → −
    const early = ev(3, jst(2026, 11, 28, 0), 72)
    expect(calendarSection(ctxOf([early], []), early).join('\n')).toMatch(/「24時間〜終了」−「開始〜24時間」= −\d/)
  })
})

describe('比べる相手', () => {
  it('当の回・開始より後に終わった回・みんなでライブ停止中の回・テストの回・マラソン以外を抜く', () => {
    const me = ev(228, jst(2026, 11, 30), 222)
    const events = [
      ev(220, jst(2026, 10, 1), 174),
      ev(221, jst(2026, 10, 10), 102),
      ev(222, jst(2026, 10, 20), 102, { eventType: 'cheerful_carnival' }),
      ev(223, jst(2026, 11, 1), 24, { name: 'テストイベント' }),
      ev(226, jst(2026, 11, 20), 102),
      ev(227, jst(2026, 11, 29), 30),
      me,
    ]
    const shapes = events.flatMap((e) => allRanks(e.id, 1.3))
    const pool = pastPool(ctxOf(events, shapes, { exclude: [226] }), me)
    // 227 は 11/29 15:00 開始・30時間で、228 の開始（11/30 15:00）より後に終わる
    expect(pool.map((e) => e.id)).toEqual([220, 221])
  })
})

describe('形を比べる相手の長さ', () => {
  const pool = [150, 150, 150, 198, 198, 198, 102].map((h, i) => ev(100 + i, jst(2026, 1, 1 + i * 10), h))
  it('同じ長さが 3 回以上ならそれだけ', () => {
    expect(shapePeers(pool, 150).events.map((e) => e.id)).toEqual([100, 101, 102])
  })
  it('足りなければ、3 回以上ある長さのうちいちばん近い長さを足す', () => {
    const p = shapePeers(pool, 102)
    expect(p.events.map((e) => e.id)).toEqual([100, 101, 102, 106])
    expect(p.label).toContain('いちばん近い 150時間の 3 回')
  })
})

const row = (at: number, progress: number, rank: number, predicted: number | null, low: number | null, high: number | null, visible = true): HistorySample => ({
  at,
  progress,
  ranks: new Map([[rank, { current: 1, predicted, low, high, visible }]]),
})

describe('予測の推移', () => {
  it('帯の外の区間を、帯の中の点や向きの変化で分ける。表に出さなかった点は数えない', () => {
    const rows = [
      row(1, 0.1, 1000, 80, 85, 95), // 終値 100 は上限より上 → 低すぎ
      row(2, 0.12, 1000, 82, 86, 96),
      row(3, 0.14, 1000, 99, 90, 110), // 中
      row(4, 0.16, 1000, 84, 88, 98), // 低すぎ（新しい区間）
      row(5, 0.18, 1000, 84, 70, 80, false), // 表に出さず（数えない）
      row(6, 0.2, 1000, 120, 105, 130), // 高すぎ（向きが変わる）
    ]
    expect(bandMisses(rows, 1000, 100)).toEqual([
      { from: 0.1, to: 0.12, n: 2, side: 'low' },
      { from: 0.16, to: 0.16, n: 1, side: 'low' },
      { from: 0.2, to: 0.2, n: 1, side: 'high' },
    ])
  })

  it('時点の後 3 時間を越えて行が無ければ欠測にする', () => {
    const rows = [row(10 * H, 0.1, 50, 1, 1, 1), row(20 * H, 0.2, 50, 1, 1, 1)]
    expect(sampleAtOrAfter(rows, 9 * H)?.at).toBe(10 * H)
    expect(sampleAtOrAfter(rows, 12 * H)).toBeNull()
  })

  it('開始24・48時間と経過50・85% の予測の誤差を、終値から出す', () => {
    const e = ev(1, 0, 100)
    const span = 100 + 1 / 60
    const rows = [24 * H, 48 * H, 0.5 * span * H, 0.85 * span * H].map((t, i) => row(t, 0, 500, [90, 95, 101, 100][i], null, null))
    const errs = earlyErrors(rows, new Map([[500, shape(1, 500, 100)]]), e, 500)
    expect(errs.map((x) => (x == null ? null : Math.round(x * 1000) / 1000))).toEqual([-0.1, -0.05, 0.01, 0])
    // 終値が無い順位は欠測
    expect(earlyErrors(rows, new Map(), e, 500)).toEqual([null, null, null, null])
  })
})

describe('キャラの名前の表', () => {
  it('サイトの表（src/pages/deck/lib/characters.ts）と同じ', () => {
    expect(CHARACTER_NAMES).toEqual(Object.fromEntries(CHARACTERS.map((c) => [c.ch, c.name])))
    expect(UNIT_NAME).toEqual(SITE_UNIT_NAME)
  })
})

describe('材料のまとめ', () => {
  const past = [ev(201, jst(2026, 9, 1), 150), ev(202, jst(2026, 9, 10), 150), ev(203, jst(2026, 9, 20), 150)]
  const me = ev(210, jst(2026, 10, 1), 150)
  const events = [...past, me]
  const shapes = [...past.flatMap((e) => allRanks(e.id, 1.2)), ...allRanks(me.id, 1.6)]

  it('節をすべて作り、当の回の後半寄りを数字で書く', () => {
    const m = buildMaterial(ctxOf(events, shapes), 210)
    expect(m.sections.every((s) => s.ok)).toBe(true)
    expect(m.sections).toHaveLength(6)
    expect(m.text).toContain('同じ長さ（150時間）で、この回の開始前に終わったマラソン 3 回（201・202・203）')
    // p^1.6 は p^1.2 より経過 50% で小さい（後半寄り）。過去でこれより小さい回は 0
    expect(m.text).toMatch(/\| 経過50% \| 33\.0% \| 43\.5% \| −24\.2% \| 0\/3 \| 欠測 \|/)
    // 推移が無い回は欠測と書く
    expect(m.text).toContain('この回の推移が取れなかった（欠測）')
  })

  it('1 節が作れなくても、ほかの節は作る（その節だけ「作れなかった」と書く）', () => {
    const broken = new Map<number, HistorySample[]>()
    broken.get = () => {
      throw new Error('壊れた推移')
    }
    const m = buildMaterial(ctxOf(events, shapes, { histories: broken }), 210)
    const ok = Object.fromEntries(m.sections.map((s) => [s.title, s.ok]))
    expect(ok['この回の予測の推移']).toBe(false)
    expect(ok['上位層の厚み（順位どうしの累積の比）']).toBe(true)
    expect(ok['回の特徴']).toBe(true)
    expect(m.text).toContain('（この節は作れなかった: 壊れた推移）')
  })

  it('最近の回には、この回の開始より後に終わった回を入れない', () => {
    const later = ev(211, jst(2026, 10, 3), 150)
    const text = recentSection(ctxOf([...events, later], [...shapes, ...allRanks(211, 1.2)]), me).join('\n')
    expect(text).toMatch(/^- 203 /m)
    expect(text).toMatch(/^- 【この回】210 /m)
    expect(text).not.toMatch(/^- 211 /m)
  })

  it('日程に無い回は、その旨だけ返す', () => {
    expect(buildMaterial(ctxOf(events, shapes), 999).text).toContain('日程が無い')
  })
})

describe('材料の取得の読み取り', () => {
  it('推移の行を読み、形の合わない行を捨てる', () => {
    const rows = parseHistoryRows({ rows: [[2, 0.2, [[50, 10, 20, 15, 25, 1]]], 'x', [1, 0.1, [[50, 5, null, null, null, 0], ['bad']]]] })
    expect(rows.map((r) => r.at)).toEqual([1, 2])
    expect(rows[0].ranks.get(50)).toEqual({ current: 5, predicted: null, low: null, high: null, visible: false })
  })

  it('イベントボーナスの★4 とバナーのキャラを配信データから引く', () => {
    const bonuses = {
      cardBonuses: [
        { eventId: 228, cardId: 1 },
        { eventId: 228, cardId: 2 },
        { eventId: 228, cardId: 3 },
        { eventId: 227, cardId: 4 },
      ],
      unitCharacters: [{ id: 12, ch: 12 }],
    }
    const cards = { cards: [{ id: 1, ch: 12, rarity: '4' }, { id: 2, ch: 11, rarity: '4' }, { id: 3, ch: 22, rarity: '3' }, { id: 4, ch: 1, rarity: '4' }] }
    expect(bonusFourOf(bonuses, cards, 228)).toEqual([12, 11])
    expect(bonusFourOf(bonuses, cards, 300)).toBeNull()
    expect(bannerChOf([{ eventId: 228, bannerGameCharacterUnitId: 12 }], bonuses, 228)).toBe(12)
    expect(bannerChOf([], bonuses, 228)).toBeNull()
  })
})

const report = {
  eventId: 210,
  name: 'テストの回',
  unit: 'street',
  durationHours: 150,
  startAt: 0,
  aggregateAt: 0,
  generatedAt: '',
  modelVersions: ['v1'],
  ranks: [
    {
      rank: 1000,
      final: 8_800_000,
      prospective: [
        { checkpoint: 0.5, progress: 0.5, modelVersion: 'v1', predicted: 8_000_000, low: 7_500_000, high: 9_000_000, error: -0.0909, inBand: true, visible: true },
        { checkpoint: 0.85, progress: 0.85, modelVersion: 'v1', predicted: 8_700_000, low: 8_600_000, high: 8_900_000, error: -0.0114, inBand: true, visible: true },
      ],
      replay: [{ p: 0.5, error: -0.05 }],
    },
  ],
} as Report

describe('一言解説と改善案の入力', () => {
  // ★ 一言解説（X に出る）の入力は、改善案の材料を足しても 1 文字も変えない
  it('一言解説の入力はこれまでと同じ', () => {
    expect(insightUser(report)).toBe(
      [
        'イベント: テストの回（150時間）',
        '',
        '1000位: 実測 880万、経過50%の予測 800万（誤差 -9.1%・8割の幅の中）、経過85%の予測 870万（誤差 -1.1%・8割の幅の中）',
        '全体: 1順位。8割の幅の中は、経過50%で1順位・経過85%で1順位',
      ].join('\n'),
    )
  })

  it('改善案の入力に材料を入れ、取れなかったときはその旨を書く', () => {
    const summary = { version: 'v', poolSize: 3, durations: [150], ranks: [] } as unknown as ModelSummary
    expect(proposalUser(report, summary, '# 追加の材料\nXYZ')).toContain('XYZ')
    expect(proposalUser(report, summary, '# 追加の材料\nXYZ')).toContain('経過50% −5.0%'.replace('−', '-'))
    expect(proposalUser(report, summary)).toContain('# 追加の材料\n取れなかった')
  })
})

describe('改善案に材料を渡す（addInsights）', () => {
  const saved = { ...process.env }
  afterEach(() => {
    vi.unstubAllGlobals()
    process.env = { ...saved }
  })

  function stub(bodies: Record<string, unknown>[]) {
    process.env.ANTHROPIC_API_KEY = 'sk-test-key'
    process.env.GH_TOKEN = 'gh-test'
    process.env.GITHUB_REPOSITORY = 'o/r'
    const sse = (o: unknown) => `event: x\ndata: ${JSON.stringify(o)}\n\n`
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.startsWith('https://api.anthropic.com')) {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return new Response(
          sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '## 案' } }) + sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }) + sse({ type: 'message_stop' }),
          { status: 200 },
        )
      }
      if (init.method === 'GET') return new Response('[]', { status: 200 })
      return new Response(JSON.stringify({ html_url: 'https://github.com/o/r/issues/1' }), { status: 201 })
    })
  }

  const summary = { version: 'v', poolSize: 3, durations: [150], ranks: [] } as unknown as ModelSummary
  const past = [ev(201, jst(2026, 9, 1), 150), ev(202, jst(2026, 9, 10), 150), ev(203, jst(2026, 9, 20), 150)]
  const me = ev(210, jst(2026, 10, 1), 150)
  const ctx = ctxOf([...past, me], [...past.flatMap((e) => allRanks(e.id, 1.2)), ...allRanks(me.id, 1.6)])

  it('材料を改善案の入力に入れ、ログには節の名前と字数だけを出す', async () => {
    const bodies: Record<string, unknown>[] = []
    stub(bodies)
    const lines: string[] = []
    await addInsights({ report, summary, posted: false, queue: async () => undefined, say: (l) => lines.push(l), context: async () => ctx })
    const user = JSON.stringify(bodies[0].messages)
    expect(user).toContain('上位層の厚み')
    expect(user).toContain('201・202・203')
    const log = lines.join('\n')
    expect(log).toMatch(/改善案の材料: \d+字/)
    // 本文（数字の表）はログに出さない（Actions のログは公開）
    expect(log).not.toContain('201・202・203')
    expect(log).not.toContain('|')
  })

  it('材料が集められなくても、改善案は材料なしで作る', async () => {
    const bodies: Record<string, unknown>[] = []
    stub(bodies)
    const lines: string[] = []
    await addInsights({
      report,
      summary,
      posted: false,
      queue: async () => undefined,
      say: (l) => lines.push(l),
      context: async () => {
        throw new Error('取得に失敗')
      },
    })
    expect(bodies).toHaveLength(1)
    expect(JSON.stringify(bodies[0].messages)).toContain('取れなかった')
    expect(lines.join('\n')).toContain('改善案の材料: 集められなかった（取得に失敗）')
    expect(lines.join('\n')).toContain('issues/1')
  })
})
