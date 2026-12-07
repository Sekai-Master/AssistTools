import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { handleRequest } from '../src/api.ts'
import { parseSchedule, runCron } from '../src/collect.ts'
import { kvGet, kvGetStamped, kvSet, putFinalsIfUnchanged, putModel, unsentPosts, upsertEvents } from '../src/db.ts'
import { FINALS_CRON } from '../src/index.ts'
import type { Env } from '../src/env.ts'
import { FINALS_GIVE_UP_MS, endOf, runFinals } from '../src/finals.ts'
import type { EventMeta, Model } from '../src/model.ts'
import { createD1 } from './d1shim.ts'

const M = 60_000
// 222 は 21:00 終了（集計 20:59:59）。順位発表は集計の10分後
const AGG = Date.UTC(2026, 10, 3, 11, 59, 59)
const EV: EventMeta = { id: 222, name: '次の回', eventType: 'marathon', unit: 'idol', startAt: AGG - 198 * 60 * M, aggregateAt: AGG, asset: 'event_next_2026' }
const SEED_ROW = { id: 1, name: '一番星', asset: null, type: 'marathon', typeLabel: 'マラソン', unit: 'none', start: '2020-10-09', days: 10, hours: 222, finals: { '50': 1 }, sources: { '50': 'x' } }

function liveBody(eventId: number, ts: number) {
  const ranks = [50, 100, 200, 500, 1000, 2000, 5000]
  return {
    data: {
      eventRankings: ranks.map((rank) => ({ eventId, rank, score: String(1e9 / rank), timestamp: new Date(ts).toISOString(), userName: '第三者' })),
    },
  }
}

/** サイトの日程（bonuses.json）の形。既定は D1 と同じ集計終了 */
const scheduleBody = (ev: EventMeta, aggregateAt = ev.aggregateAt) => ({
  events: [{ id: ev.id, name: ev.name, type: ev.eventType, unit: ev.unit, startAt: ev.startAt, aggregateAt, asset: ev.asset }],
})

async function setup(ev: EventMeta = EV, withTable = true) {
  const env: Env = { DB: createD1(), SITE_ORIGIN: 'https://site.example' }
  await upsertEvents(env.DB, [ev])
  if (withTable) await kvSet(env.DB, 'finals', { events: [SEED_ROW], updatedAt: 0 }, 0)
  let calls = 0
  let scheduleCalls = 0
  // live は sekai.best、日程はサイトの bonuses.json。数えるのは live の取得だけ（日程は scheduleCalls）
  const fetcher = (live: unknown, schedule: unknown = scheduleBody(ev)) =>
    (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/CardDatas/bonuses.json')) {
        scheduleCalls++
        return Response.json(schedule)
      }
      calls++
      return Response.json(live)
    }) as unknown as typeof fetch
  return { env, fetcher, calls: () => calls, scheduleCalls: () => scheduleCalls }
}

/** 確定には、5分以上あけた2回の live で6順位とも同じ値が要る。1回目（終了15分後）で見て、2回目（20分後）で足す */
async function finalsTwice(env: Env, f: typeof fetch, end = endOf(AGG)) {
  expect(await runFinals(env, end + 15 * M, f)).toMatchObject({ status: 'waiting' })
  return runFinals(env, end + 20 * M, f)
}

const tableOf = async (env: Env) => (JSON.parse((await kvGet(env.DB, 'finals')) as string) as { events: { id: number; type: string; finals: Record<string, number> }[] }).events

describe('終わった直後の回を歴代の表へ（finals.ts）', () => {
  it('終了から15分で確定後の点を見て、20分後に同じ値ならば表に足し、終了20分後の時刻付きで投稿を積む', async () => {
    const { env, fetcher } = await setup()
    const r = await finalsTwice(env, fetcher(liveBody(222, AGG + 13 * M)))
    expect(r).toEqual({ status: 'added', eventId: 222, queued: true })
    const row = (await tableOf(env)).find((e) => e.id === 222)
    expect(row?.finals).toEqual({ '50': 2e7, '100': 1e7, '200': 5e6, '500': 2e6, '1000': 1e6, '2000': 5e5 })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(post.id).toBe('222:history')
    expect(JSON.parse(post.payload as string)).toEqual({ kind: 'history', eventId: 222, postAt: Date.UTC(2026, 10, 3, 12, 20) })
    expect(post.text).toContain('https://site.example/border/history?event=222')
  })

  // みんなでライブ停止中の回（special.ts の一覧 ∪ 有効な版の一覧）は、Bot が「みんなでライブ停止中の開催」の印を付けられるよう special を足す
  it('一覧の回（226）の歴代ボーダーの投稿は payload に special: solo。有効な版の一覧に足した回も同じ', async () => {
    const ev226: EventMeta = { ...EV, id: 226, asset: 'event_memories_wds_2026' }
    const a = await setup(ev226)
    expect(await finalsTwice(a.env, a.fetcher(liveBody(226, AGG + 13 * M)))).toMatchObject({ status: 'added', queued: true })
    const [p226] = await unsentPosts(a.env.DB, 'x')
    expect(JSON.parse(p226.payload as string)).toEqual({ kind: 'history', eventId: 226, postAt: Date.UTC(2026, 10, 3, 12, 20), special: 'solo' })

    const b = await setup()
    await putModel(b.env.DB, { version: 'v', createdAt: '', algorithm: 'share-median-v1', grid: [], ranks: {}, special: { events: [222] } } as unknown as Model, {}, 0)
    await finalsTwice(b.env, b.fetcher(liveBody(222, AGG + 13 * M)))
    const [p222] = await unsentPosts(b.env.DB, 'x')
    expect(JSON.parse(p222.payload as string)).toMatchObject({ eventId: 222, special: 'solo' })
  })

  it('終了から15分より前と、3時間より後は何もしない（D1 を1回引くだけ）', async () => {
    const { env, fetcher, calls } = await setup()
    expect(await runFinals(env, endOf(AGG) + 14 * M, fetcher(liveBody(222, AGG + 13 * M)))).toEqual({ status: 'idle' })
    expect(await runFinals(env, AGG + FINALS_GIVE_UP_MS, fetcher(liveBody(222, AGG + 13 * M)))).toEqual({ status: 'idle' })
    expect(calls()).toBe(0)
  })

  it('順位発表より前の点・別の回の live なら待つ（表も投稿も変えない）', async () => {
    const { env, fetcher } = await setup()
    expect((await runFinals(env, endOf(AGG) + 15 * M, fetcher(liveBody(222, AGG + 10 * M)))).status).toBe('waiting')
    expect((await runFinals(env, endOf(AGG) + 15 * M, fetcher(liveBody(223, AGG + 13 * M)))).status).toBe('waiting')
    expect((await tableOf(env)).map((e) => e.id)).toEqual([1])
    expect(await unsentPosts(env.DB, 'x')).toEqual([])
  })

  it('表に入っている回は取りに行かない。表がまだ無ければ作らない（種は解析ジョブが入れる）', async () => {
    const a = await setup()
    await finalsTwice(a.env, a.fetcher(liveBody(222, AGG + 13 * M)))
    expect((await runFinals(a.env, endOf(AGG) + 25 * M, a.fetcher(liveBody(222, AGG + 13 * M)))).status).toBe('skip')
    expect(a.calls()).toBe(2)
    expect(a.scheduleCalls()).toBe(2)
    const b = await setup(EV, false)
    expect(await runFinals(b.env, endOf(AGG) + 15 * M, b.fetcher(liveBody(222, AGG + 13 * M)))).toMatchObject({ status: 'skip', reason: '表がまだ無い' })
    expect(await kvGet(b.env.DB, 'finals')).toBeNull()
  })

  it('ワールドリンクは表に足すが投稿は積まない。Memories は素材名で種別を上書き', async () => {
    const wl = await setup({ ...EV, eventType: 'world_bloom', asset: 'event_wl_2026' })
    expect(await finalsTwice(wl.env, wl.fetcher(liveBody(222, AGG + 13 * M)))).toEqual({ status: 'added', eventId: 222, queued: false })
    expect((await tableOf(wl.env)).find((e) => e.id === 222)?.type).toBe('world_bloom')
    expect(await unsentPosts(wl.env.DB, 'x')).toEqual([])
    const mem = await setup({ ...EV, unit: 'none', asset: 'event_memories_vbs_2027' })
    await finalsTwice(mem.env, mem.fetcher(liveBody(222, AGG + 13 * M)))
    expect((await tableOf(mem.env)).find((e) => e.id === 222)?.type).toBe('memories')
  })

  it('日程の素材名は URL に使える文字だけ通し、イベントの表に入る', async () => {
    const [ok, bad] = parseSchedule({ events: [{ ...EV, type: 'marathon', asset: 'event_next_2026' }, { ...EV, id: 223, type: 'marathon', asset: '../x' }] }, AGG)
    expect(ok.asset).toBe('event_next_2026')
    expect(bad.asset).toBeNull()
  })
})

describe('見回りの守り（#159 レビュー）', () => {
  it('素材名が無い回は足さずに待つ（Memories をマラソンとして入れない）', async () => {
    const { env, fetcher, calls } = await setup({ ...EV, asset: null })
    expect(await runFinals(env, endOf(AGG) + 15 * M, fetcher(liveBody(222, AGG + 13 * M)))).toMatchObject({ status: 'waiting', reason: '素材名がまだ無い' })
    expect(calls()).toBe(0)
  })

  it('live が読めない・失敗なら待つ', async () => {
    const { env } = await setup()
    const boom = (async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    expect((await runFinals(env, endOf(AGG) + 15 * M, boom)).status).toBe('waiting')
    const bad = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch
    expect(await runFinals(env, endOf(AGG) + 15 * M, bad)).toMatchObject({ status: 'waiting', reason: 'live 503' })
  })

  it('読んだあとに表が書き換わっていたら、表も投稿も書かない', async () => {
    const { env } = await setup()
    const before = await kvGetStamped(env.DB, 'finals')
    await kvSet(env.DB, 'finals', { events: [SEED_ROW], updatedAt: 5 }, 5)
    const post = { id: '222:history', eventId: 222, kind: 'history', text: 't', payload: { kind: 'history', eventId: 222 } }
    expect(await putFinalsIfUnchanged(env.DB, { events: [] }, before?.at ?? -1, 10, post)).toBe(false)
    expect((await kvGetStamped(env.DB, 'finals'))?.at).toBe(5)
    expect(await unsentPosts(env.DB, 'x')).toEqual([])
    expect(await putFinalsIfUnchanged(env.DB, { events: [] }, 5, 10, post)).toBe(true)
    expect((await unsentPosts(env.DB, 'x')).map((p) => p.id)).toEqual(['222:history'])
  })

  it('管理 API の表の書き込みは、読んだときの更新時刻と違えば 409', async () => {
    const { env } = await setup()
    env.ADMIN_TOKEN = 'tok'
    const put = (expectUpdatedAt?: number) =>
      handleRequest(
        new Request('https://w/admin/finals', {
          method: 'PUT',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({ events: [SEED_ROW], expectUpdatedAt }),
        }),
        env,
      )
    expect((await put(12345)).status).toBe(409)
    expect((await put(0)).status).toBe(200)
    expect((await put()).status).toBe(200)
  })

  it('見回りの Cron の文字列は wrangler.jsonc と同じ', () => {
    const conf = fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
    expect(conf).toContain(`"${FINALS_CRON}"`)
  })
})

/**
 * メンテナンスで終了が延びた回（監査 3.3-1）。延長がマスタに入ったのが最終日の解析ジョブ（10:45）より後だと、D1 の集計終了は古いまま。
 * 旧コードは旧終了＋15分に途中の点を終値として書き、歴代ボーダーの投稿も積んでいた（解析ジョブも上書きしない）
 */
describe('終了の延長（監査 3.3-1）', () => {
  /** 延長中の live: 時刻が進むたびに値も伸びる（順位発表より後の点だが、確定値ではない） */
  const growing = (eventId: number, ts: number) => {
    const body = liveBody(eventId, ts)
    return { data: { eventRankings: body.data.eventRankings.map((r) => ({ ...r, score: String(Number(r.score) + Math.round((ts - AGG) / M)) })) } }
  }
  const aggOf = async (env: Env, id: number) => (await env.DB.prepare('SELECT aggregate_at AS a FROM events WHERE id = ?1').bind(id).first<{ a: number }>())?.a

  it('5分たたないうちの2回目では確定しない（1回目の観測は残し、5分たった回で足す）', async () => {
    const { env, fetcher } = await setup()
    const f = fetcher(liveBody(222, AGG + 13 * M))
    expect(await runFinals(env, endOf(AGG) + 15 * M, f)).toMatchObject({ status: 'waiting' })
    expect(await runFinals(env, endOf(AGG) + 18 * M, f)).toMatchObject({ status: 'waiting' })
    expect(await runFinals(env, endOf(AGG) + 20 * M, f)).toMatchObject({ status: 'added' })
  })

  it('6順位のうち1つでも値が違えば確定せず、その値で見比べ直す', async () => {
    const { env, fetcher } = await setup()
    const a = liveBody(222, AGG + 12 * M)
    const b = liveBody(222, AGG + 15 * M)
    b.data.eventRankings[5].score = '500001'
    expect((await runFinals(env, endOf(AGG) + 15 * M, fetcher(a))).status).toBe('waiting')
    expect((await runFinals(env, endOf(AGG) + 20 * M, fetcher(b))).status).toBe('waiting')
    expect(await unsentPosts(env.DB, 'x')).toEqual([])
    expect(await runFinals(env, endOf(AGG) + 25 * M, fetcher(b))).toMatchObject({ status: 'added' })
    expect((await tableOf(env)).find((e) => e.id === 222)?.finals['2000']).toBe(500001)
  })

  it('延長で値が伸び続けているあいだは、3時間たっても確定しない（表も投稿も変えない）', async () => {
    const { env, fetcher } = await setup()
    for (let k = 15; k * M < FINALS_GIVE_UP_MS; k += 5) {
      const r = await runFinals(env, endOf(AGG) + k * M, fetcher(growing(222, AGG + (k - 1) * M)))
      expect(r.status).toBe('waiting')
    }
    expect((await tableOf(env)).map((e) => e.id)).toEqual([1])
    expect(await unsentPosts(env.DB, 'x')).toEqual([])
  })

  it('サイトの日程で終了が延びていれば、旧終了では確定せず集計終了を延ばし、新しい終了で確定する', async () => {
    const NEW = AGG + 2 * 60 * M
    const { env, fetcher } = await setup()
    const sched = scheduleBody(EV, NEW)
    // 旧終了＋15分: 日程を見て延長に気づき、live を見ずに待つ
    expect(await runFinals(env, endOf(AGG) + 15 * M, fetcher(growing(222, AGG + 14 * M), sched))).toMatchObject({ status: 'waiting', eventId: 222 })
    expect(await aggOf(env, 222)).toBe(NEW)
    // 旧終了＋20分は、もう「終わった直後の回」ではない
    expect(await runFinals(env, endOf(AGG) + 20 * M, fetcher(growing(222, AGG + 19 * M), sched))).toEqual({ status: 'idle' })
    // 新しい終了の15分後・20分後で確定。投稿の時刻も新しい終了から数える
    const f = fetcher(liveBody(222, NEW + 13 * M), sched)
    expect(await finalsTwice(env, f, endOf(NEW))).toMatchObject({ status: 'added', eventId: 222 })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(JSON.parse(post.payload as string).postAt).toBe(endOf(NEW) + 20 * M)
  })

  it('サイトの日程が古く早い集計終了を返しても、D1 の集計終了を早めない', async () => {
    const { env, fetcher } = await setup()
    await runFinals(env, endOf(AGG) + 15 * M, fetcher(liveBody(222, AGG + 13 * M), scheduleBody(EV, AGG - 60 * M)))
    expect(await aggOf(env, 222)).toBe(AGG)
  })

  it('日程が読めなくても確定は止めない（live の2回の見比べだけで決める）', async () => {
    const { env } = await setup()
    const f = (async (input: RequestInfo | URL) =>
      String(input).endsWith('/CardDatas/bonuses.json') ? new Response('x', { status: 503 }) : Response.json(liveBody(222, AGG + 13 * M))) as unknown as typeof fetch
    expect(await finalsTwice(env, f)).toMatchObject({ status: 'added' })
  })

  it('別の回・別の集計終了のときの1回目の観測は使わない', async () => {
    const { env, fetcher } = await setup()
    await kvSet(env.DB, 'finals:probe', { eventId: 221, aggregateAt: AGG, at: endOf(AGG), scores: [2e7, 1e7, 5e6, 2e6, 1e6, 5e5] }, 0)
    expect((await runFinals(env, endOf(AGG) + 15 * M, fetcher(liveBody(222, AGG + 13 * M)))).status).toBe('waiting')
    await kvSet(env.DB, 'finals:probe', { eventId: 222, aggregateAt: AGG - 60 * M, at: endOf(AGG), scores: [2e7, 1e7, 5e6, 2e6, 1e6, 5e5] }, 0)
    expect((await runFinals(env, endOf(AGG) + 20 * M, fetcher(liveBody(222, AGG + 13 * M)))).status).toBe('waiting')
  })

  it('確定が終了20分より遅れたら、投稿の時刻は積んだ時刻にする（Bot は積んだ時刻より前の時刻を時刻付きとして扱わない）', async () => {
    const { env, fetcher } = await setup()
    const f = fetcher(liveBody(222, AGG + 13 * M))
    await runFinals(env, endOf(AGG) + 25 * M, f)
    expect(await runFinals(env, endOf(AGG) + 30 * M, f)).toMatchObject({ status: 'added' })
    const [post] = await unsentPosts(env.DB, 'x')
    expect(JSON.parse(post.payload as string).postAt).toBe(endOf(AGG) + 30 * M)
    expect(post.created_at).toBe(endOf(AGG) + 30 * M)
  })
})

describe('開催中の日程の取り直し（runCron。監査 3.3-1）', () => {
  const H = 60 * M
  const fetchFor = (live: unknown, schedule: unknown) => {
    let scheduleCalls = 0
    const f = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/CardDatas/bonuses.json')) {
        scheduleCalls++
        return Response.json(schedule)
      }
      return Response.json(live)
    }) as unknown as typeof fetch
    return { f, scheduleCalls: () => scheduleCalls }
  }
  const aggOf = async (env: Env) => (await env.DB.prepare('SELECT aggregate_at AS a FROM events WHERE id = 222').first<{ a: number }>())?.a

  it('終了の3時間前より前は日程を読まない（開催中の 288KB の parse を増やさない）', async () => {
    const { env } = await setup()
    const { f, scheduleCalls } = fetchFor(liveBody(222, AGG - 4 * H), scheduleBody(EV, AGG + 2 * H))
    expect((await runCron(env, AGG - 3 * H - 10 * M, f)).status).toBe('collected')
    expect(scheduleCalls()).toBe(0)
    expect(await aggOf(env)).toBe(AGG)
  })

  it('終了の3時間前からは日程を読み直し、延びていれば集計終了を延ばす（旧終了の1時間後を過ぎても収集を続ける）', async () => {
    const { env } = await setup()
    const NEW = AGG + 2 * H
    const { f, scheduleCalls } = fetchFor(liveBody(222, AGG - 2 * H), scheduleBody(EV, NEW))
    expect((await runCron(env, AGG - 2 * H, f)).status).toBe('collected')
    expect(scheduleCalls()).toBe(1)
    expect(await aggOf(env)).toBe(NEW)
    const later = fetchFor(liveBody(222, AGG + 90 * M), scheduleBody(EV, NEW))
    expect(await runCron(env, AGG + 90 * M, later.f)).toMatchObject({ status: 'collected', eventId: 222 })
  })

  it('日程が早い集計終了を返しても早めない。日程が読めなくても収集は続ける', async () => {
    const { env } = await setup()
    const early = fetchFor(liveBody(222, AGG - H), scheduleBody(EV, AGG - 2 * H))
    expect((await runCron(env, AGG - H, early.f)).status).toBe('collected')
    expect(await aggOf(env)).toBe(AGG)
    const broken = (async (input: RequestInfo | URL) =>
      String(input).endsWith('/CardDatas/bonuses.json') ? new Response('x', { status: 500 }) : Response.json(liveBody(222, AGG - 30 * M))) as unknown as typeof fetch
    expect((await runCron(env, AGG - 30 * M, broken)).status).toBe('collected')
  })
})
