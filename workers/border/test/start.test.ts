import { describe, expect, it } from 'vitest'
import { kvSet, putModel, unsentPosts, upsertEvents } from '../src/db.ts'
import type { Env } from '../src/env.ts'
import type { Model } from '../src/model.ts'
import { xWeight } from '../src/posts.ts'
import { START_SOLO_NOTE, START_TEXT_MAX_WEIGHT, firstPredictionAt, runStart, startText } from '../src/start.ts'
import { createD1 } from './d1shim.ts'

const H = 3_600_000
const M = 60_000
// 222 MORE MORE JUMP！ Memories: 10/26 15:00 〜 10/30 20:59:59（日本時間）
const START = Date.UTC(2026, 9, 26, 6, 0)
const AGG = Date.UTC(2026, 9, 30, 11, 59, 59)
const SITE = 'https://sekaimaster.pages.dev'

const row = (id: number, name: string, type: string, hours: number, finals: Record<string, number>) => ({
  id,
  name,
  asset: null,
  type,
  typeLabel: type,
  unit: 'none',
  start: '2026-01-01',
  days: 5,
  hours,
  finals,
  sources: {},
})
// 歴代の表（kv finals）の一部。221 が同じ種別（Memories）・同じ長さ（102時間）の直近の回
const TABLE = {
  events: [
    row(200, '古いMemories', 'memories', 102, { '50': 1, '100': 2, '1000': 3 }),
    row(219, 'マラソン102', 'marathon', 102, { '50': 9, '100': 9, '1000': 9 }),
    row(220, 'WL102', 'world_bloom', 102, { '50': 9, '100': 9, '1000': 9 }),
    row(221, 'Vivid BAD SQUAD Memories', 'memories', 102, { '50': 96_655_348, '100': 77_323_232, '200': 36_277_425, '500': 25_250_108, '1000': 22_028_987, '2000': 7_234_025 }),
  ],
}

async function setup(over: { type?: string; asset?: string | null; name?: string; table?: unknown } = {}) {
  const env: Env = { DB: createD1(), SITE_ORIGIN: SITE, ADMIN_TOKEN: 'tok' }
  await upsertEvents(env.DB, [
    {
      id: 222,
      name: over.name ?? 'MORE MORE JUMP！ Memories',
      eventType: over.type ?? 'marathon',
      unit: 'none',
      startAt: START,
      aggregateAt: AGG,
      asset: over.asset === undefined ? 'event_memories_mmj_2026' : over.asset,
    },
  ])
  if (over.table !== null) await kvSet(env.DB, 'finals', over.table ?? TABLE, 0)
  return env
}

describe('開始の告知の本文（startText）', () => {
  // 2026-10-26 に親セッションが手で出した 222 の文面を基準にする（ハッシュタグは Bot が X にだけ足す）
  it('222: 手で出した文面と同じ', async () => {
    const env = await setup()
    await runStart(env, START - 30 * M)
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.text).toBe(
      [
        'まもなく15:00から「MORE MORE JUMP！ Memories」開始🎶（10/30 20:59まで・102時間）',
        '',
        '同じ長さの前回「Vivid BAD SQUAD Memories」の最終ボーダーは100位 7,732万・1000位 2,203万。',
        '予測は10/27 15時ごろから、日報は毎日21時ごろ。',
        'https://sekaimaster.pages.dev/border/history',
      ].join('\n'),
    )
    // Bot が足すハッシュタグ（重み28）込みでも 280 未満
    expect(xWeight(`${post.text}\n#プロセカボーダー`)).toBeLessThan(280)
  })

  it('前例が無ければそう書く（マラソンは予測が参考値になると添える）。チアフルは予測に触れない', () => {
    const base = { name: 'X', startAt: START, aggregateAt: AGG, hours: 102, typeLabel: 'マラソン', prev: null, firstPredictionAt: START + 24 * H + 3 * M, dailyAt: START + 6 * H }
    expect(startText(base, SITE)).toContain('同じ長さ（102時間）のマラソンは過去にありません。予測は外れやすい参考値になります。')
    const cheer = startText({ ...base, typeLabel: 'チアフル', firstPredictionAt: null }, SITE)
    expect(cheer).toContain('同じ長さ（102時間）のチアフルは過去にありません。')
    expect(cheer).not.toContain('予測')
    expect(cheer).toContain('日報は毎日21時ごろ。')
  })

  it('名前がとても長くても重みの上限に収める（予定の行 → 名前の順に削る）', () => {
    const prev = { id: 1, name: '前'.repeat(80), finals: { '100': 1e8, '1000': 3e7 } }
    for (const n of [10, 40, 80, 200]) {
      const t = startText({ name: '長'.repeat(n), startAt: START, aggregateAt: AGG, hours: 102, typeLabel: 'Memories', prev, firstPredictionAt: START + 24 * H, dailyAt: START + 6 * H }, SITE)
      expect(xWeight(t), String(n)).toBeLessThanOrEqual(START_TEXT_MAX_WEIGHT)
      expect(t.startsWith('まもなく15:00から「')).toBe(true)
    }
  })

  it('最初の予測は節目のうち最も早いもの（ふつうは開始24時間、48時間未満の回は経過50%）を、投稿の出る回（:03・:33）に丸める', () => {
    expect(firstPredictionAt({ startAt: START, aggregateAt: AGG })).toBe(START + 24 * H + 3 * M)
    // 40時間の回は経過50%（20時間後）が先
    expect(firstPredictionAt({ startAt: START, aggregateAt: START + 40 * H - 1000 })).toBe(START + 20 * H + 3 * M)
  })
})

describe('開始の告知を積む（runStart）', () => {
  it('開始75分前〜15分前の見回りで、開始15分前の時刻を付けて1回だけ積む', async () => {
    const env = await setup()
    expect(await runStart(env, START - 76 * M)).toEqual({ status: 'idle' })
    expect(await runStart(env, START - 70 * M)).toEqual({ status: 'queued', id: '222:start' })
    expect(await runStart(env, START - 65 * M)).toEqual({ status: 'exists', id: '222:start' })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.kind).toBe('start')
    const payload = JSON.parse(post.payload as string)
    expect(payload).toMatchObject({
      kind: 'start',
      postAt: START - 15 * M,
      event: { id: 222, type: 'memories', typeLabel: 'Memories', unit: 'idol', asset: 'event_memories_mmj_2026', hours: 102 },
      prev: { id: 221, name: 'Vivid BAD SQUAD Memories' },
      firstPredictionAt: START + 24 * H + 3 * M,
      dailyAt: Date.UTC(2026, 9, 26, 12),
    })
    expect(payload.prev.finals['2000']).toBe(7_234_025)
  })

  // 230 の素材名は event_memories_nig_2026。対応表に無いと「告知の対象外」で飛ばされ、12/21 14:45 に告知が出なかった
  it('230 25時、ナイトコードで。 Memories（素材名 nig）の告知は積まれる', async () => {
    const env = await setup({ asset: 'event_memories_nig_2026', name: '25時、ナイトコードで。 Memories' })
    expect(await runStart(env, START - 30 * M)).toMatchObject({ status: 'queued' })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.text).toContain('「25時、ナイトコードで。 Memories」')
    expect(JSON.parse(post.payload as string)).toMatchObject({ kind: 'start', event: { type: 'memories', unit: 'school_refusal' } })
  })

  it('15分前を過ぎてから気づいた回・開始後は積まない', async () => {
    expect(await runStart(await setup(), START - 15 * M)).toEqual({ status: 'idle' })
    expect(await runStart(await setup(), START + 5 * M)).toEqual({ status: 'idle' })
  })

  it('比べる回は同じ種別・同じ長さの直近の回。ワールドリンクと別の種別は使わない。無ければ前例なし', async () => {
    // マラソンとして見ると 219（マラソン102）。Memories の 221 や WL の 220 は使わない
    const env = await setup({ asset: 'event_some_2026' })
    await runStart(env, START - 30 * M)
    const [post] = await unsentPosts(env.DB, 'x')
    expect(JSON.parse(post.payload as string).prev).toMatchObject({ id: 219 })
    // 100位・1000位の終値が欠けた回は比べる相手にしない（本文が崩れる）
    const holes = await setup({ table: { events: [TABLE.events[0], row(219, '欠けた回', 'memories', 102, { '50': 1 })] } })
    await runStart(holes, START - 30 * M)
    const [p3] = await unsentPosts(holes.DB, 'x')
    expect(JSON.parse(p3.payload as string).prev).toMatchObject({ id: 200, name: '古いMemories' })
    const none = await setup({ table: { events: [] } })
    await runStart(none, START - 30 * M)
    const [p2] = await unsentPosts(none.DB, 'x')
    expect(JSON.parse(p2.payload as string).prev).toBeNull()
    expect(p2.text).toContain('過去にありません')
  })

  it('チアフルは最初の予測の時刻を持たない。ワールドリンク・素材名の無い回・テストの回は積まない', async () => {
    const cheer = await setup({ type: 'cheerful_carnival', asset: 'event_cc_2026' })
    await runStart(cheer, START - 30 * M)
    const [post] = await unsentPosts(cheer.DB, 'x')
    expect(JSON.parse(post.payload as string).firstPredictionAt).toBeNull()
    expect(await runStart(await setup({ type: 'world_bloom' }), START - 30 * M)).toEqual({ status: 'idle' })
    expect(await runStart(await setup({ asset: null }), START - 30 * M)).toMatchObject({ status: 'skip', reason: '素材名がまだ無い' })
    expect(await runStart(await setup({ name: 'テストイベント' }), START - 30 * M)).toMatchObject({ status: 'skip' })
  })
})

/**
 * みんなでライブ停止中の回（226・227。special.ts）は「同じ種別・同じ長さの前回」にしない（2026-11-19 指示書）。
 * 227 は 2026-11-24 に一覧に入った（公式の追記で停止のまま開催と決まった）。一覧に無い回の例には、架空の 228・229 を使う
 */
describe('開始の告知: みんなでライブ停止中の回を前例にしない', () => {
  // 227 はマスタの値（素材名 event_memories_lon_2026・11/25 15:00 開始・102時間。2026-11-24 確認）
  const S227 = Date.UTC(2026, 10, 25, 6, 0)
  const A227 = S227 + 102 * H - 1000
  // 228・229 は架空の回（一覧に無い Memories・102時間）
  const S228 = S227 + 6 * 24 * H
  const S229 = S228 + 6 * 24 * H
  const base = [
    row(222, 'MORE MORE JUMP！ Memories', 'memories', 102, { '50': 1, '100': 2, '1000': 3 }),
    row(226, 'ワンダーランズ×ショウタイム Memories', 'memories', 102, { '50': 4, '100': 5, '1000': 6 }),
    row(227, 'Leo/need Memories', 'memories', 102, { '50': 7, '100': 8, '1000': 9 }),
  ]
  const with228 = [...base, row(228, 'e228', 'memories', 102, { '50': 10, '100': 11, '1000': 12 })]
  async function envWith(id: number, start: number, agg: number, asset: string, events = base) {
    const env: Env = { DB: createD1(), SITE_ORIGIN: SITE, ADMIN_TOKEN: 'tok' }
    await upsertEvents(env.DB, [{ id, name: `e${id}`, eventType: 'marathon', unit: 'none', startAt: start, aggregateAt: agg, asset }])
    await kvSet(env.DB, 'finals', { events }, 0)
    return env
  }
  const prevOf = async (env: Env) => {
    const [post] = await unsentPosts(env.DB, 'x')
    return JSON.parse(post.payload as string).prev as { id: number } | null
  }

  it('このファイルの一覧（SOLO_ONLY_EVENTS）の 226・227 は飛ばす', async () => {
    const env = await envWith(228, S228, S228 + 102 * H - 1000, 'event_memories_vs_2026')
    expect(await runStart(env, S228 - 30 * M)).toMatchObject({ status: 'queued' })
    expect(await prevOf(env)).toMatchObject({ id: 222 })
  })

  it('有効な版のモデルの一覧（model.special.events）に足した回も飛ばす（Worker を反映し直さなくてよい）', async () => {
    const env = await envWith(229, S229, S229 + 102 * H - 1000, 'event_memories_25_2026', with228)
    const model = { version: 'share-median-v1@e225-x', createdAt: '', algorithm: 'share-median-v1', grid: [], ranks: {}, special: { events: [226, 227, 228] } }
    await putModel(env.DB, model as unknown as Model, {}, 0)
    await runStart(env, S229 - 30 * M)
    expect(await prevOf(env)).toMatchObject({ id: 222 })
  })

  it('有効な版のモデルが無い・一覧が無いときは、このファイルの一覧だけで飛ばす', async () => {
    const env = await envWith(229, S229, S229 + 102 * H - 1000, 'event_memories_25_2026', with228)
    await putModel(env.DB, { version: 'v', createdAt: '', algorithm: 'share-median-v1', grid: [], ranks: {} } as unknown as Model, {}, 0)
    await runStart(env, S229 - 30 * M)
    expect(await prevOf(env)).toMatchObject({ id: 228 })
  })

  /**
   * 一覧の回そのものの告知（226 は 11/20 14:45）。みんなでライブのある回の終値は比べ物にならないので、
   * 「同じ長さの前回の終値」の行を特別対応の一文に替え、画像のデータ（payload）にも前回を載せない（2026-11-19 指揮）
   */
  it('一覧の回そのものの告知は、前回の終値の行を特別対応の一文に替え、payload の prev は null', async () => {
    const S226 = Date.UTC(2026, 10, 20, 6, 0)
    const env = await envWith(226, S226, S226 + 102 * H - 1000, 'event_memories_wds_2026')
    await upsertEvents(env.DB, [{ id: 226, name: 'ワンダーランズ×ショウタイム Memories', eventType: 'marathon', unit: 'none', startAt: S226, aggregateAt: S226 + 102 * H - 1000, asset: 'event_memories_wds_2026' }])
    expect(await runStart(env, S226 - 30 * M)).toMatchObject({ status: 'queued', id: '226:start' })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.text).toBe(
      [
        'まもなく15:00から「ワンダーランズ×ショウタイム Memories」開始🎶（11/24 20:59まで・102時間）',
        '',
        START_SOLO_NOTE,
        '予測は11/21 15時ごろから、日報は毎日21時ごろ。',
        'https://sekaimaster.pages.dev/border/history',
      ].join('\n'),
    )
    expect(post.text).not.toContain('前回')
    expect(post.text).not.toContain('過去にありません')
    expect(xWeight(post.text)).toBeLessThanOrEqual(START_TEXT_MAX_WEIGHT)
    const payload = JSON.parse(post.payload as string)
    expect(payload).toMatchObject({ kind: 'start', prev: null, special: 'solo', event: { id: 226, type: 'memories', hours: 102 } })
    expect(JSON.stringify(payload)).not.toContain('MORE MORE JUMP')
  })

  // 227 の告知（11/25 14:45）。マスタの値そのままで、有効な版のモデルに一覧が無くても（このファイルの一覧だけで）特別対応になる
  it('227 Leo/need Memories の告知は、このファイルの一覧だけで特別対応の一文になり、payload の prev は null', async () => {
    const env = await envWith(227, S227, A227, 'event_memories_lon_2026')
    await upsertEvents(env.DB, [{ id: 227, name: 'Leo/need Memories', eventType: 'marathon', unit: 'none', startAt: S227, aggregateAt: A227, asset: 'event_memories_lon_2026' }])
    expect(await runStart(env, S227 - 30 * M)).toMatchObject({ status: 'queued', id: '227:start' })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.text).toBe(
      [
        'まもなく15:00から「Leo/need Memories」開始🎶（11/29 20:59まで・102時間）',
        '',
        START_SOLO_NOTE,
        '予測は11/26 15時ごろから、日報は毎日21時ごろ。',
        'https://sekaimaster.pages.dev/border/history',
      ].join('\n'),
    )
    expect(xWeight(post.text)).toBeLessThanOrEqual(START_TEXT_MAX_WEIGHT)
    expect(JSON.parse(post.payload as string)).toMatchObject({ kind: 'start', prev: null, special: 'solo', event: { id: 227, type: 'memories', unit: 'light_sound', hours: 102 } })
  })

  it('有効な版のモデルの一覧に足した回（228 など）の告知も同じにする。一覧に無い回の payload には special を付けない', async () => {
    const A228 = S228 + 102 * H - 1000
    const env = await envWith(228, S228, A228, 'event_memories_vs_2026')
    const model = { version: 'share-median-v1@e225-x', createdAt: '', algorithm: 'share-median-v1', grid: [], ranks: {}, special: { events: [226, 227, 228] } }
    await putModel(env.DB, model as unknown as Model, {}, 0)
    await runStart(env, S228 - 30 * M)
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.text).toContain(START_SOLO_NOTE)
    expect(JSON.parse(post.payload as string)).toMatchObject({ prev: null, special: 'solo' })

    const plain = await envWith(228, S228, A228, 'event_memories_vs_2026')
    await runStart(plain, S228 - 30 * M)
    const [p2] = await unsentPosts(plain.DB, 'x')
    expect(p2.text).not.toContain(START_SOLO_NOTE)
    expect('special' in JSON.parse(p2.payload as string)).toBe(false)
  })

  it('名前がとても長くても、特別対応の一文を残したまま重みの上限に収める', () => {
    for (const n of [10, 40, 80, 200]) {
      const t = startText({ name: '長'.repeat(n), startAt: START, aggregateAt: AGG, hours: 102, typeLabel: 'Memories', prev: null, firstPredictionAt: START + 24 * H, dailyAt: START + 6 * H, special: true }, SITE)
      expect(xWeight(t), String(n)).toBeLessThanOrEqual(START_TEXT_MAX_WEIGHT)
      expect(t).toContain(START_SOLO_NOTE)
    }
  })
})
