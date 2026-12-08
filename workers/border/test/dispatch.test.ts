import { describe, expect, it } from 'vitest'
import { kvGet, upsertEvents } from '../src/db.ts'
import {
  ANALYSIS_WORKFLOW,
  CARD_MIDDAY_SLOT_JST,
  CARD_REFRESH_SLOTS_UTC,
  CARD_REFRESH_WORKFLOW,
  MUSIC_REFRESH_WORKFLOW,
  SCHEDULE_WORKFLOW,
  analysisSlotStart,
  cardRefreshSlotStart,
  musicRefreshSlotStart,
  dispatchWorkflow,
  runAnalysisDispatch,
  runCardRefreshDispatch,
  runMusicRefreshDispatch,
  runScheduleDispatch,
  slotStartIn,
} from '../src/dispatch.ts'
import type { Env } from '../src/env.ts'
import type { EventMeta } from '../src/model.ts'
import { createD1 } from './d1shim.ts'

const M = 60_000
const H = 60 * M
/** 10/31 22:45（日本時間）＝ 13:45 UTC。解析ジョブの夜の起動の時刻 */
const NIGHT = Date.UTC(2026, 9, 31, 13, 45, 20)
/** 11/1 0:00（日本時間）＝ 10/31 15:00 UTC。毎時0〜4分の見回り */
const HOURLY = Date.UTC(2026, 9, 31, 15, 0, 20)

const event = (id: number, startAt: number, hours: number): EventMeta => ({
  id,
  name: `イベント${id}`,
  eventType: 'marathon',
  unit: 'none',
  startAt,
  aggregateAt: startAt + hours * H - 1000,
  asset: `event_test_${id}`,
})

function envOf(token: string | null = 'ghtok') {
  const env: Env = { DB: createD1(), SITE_ORIGIN: 'https://site.example', ADMIN_TOKEN: 'tok', GITHUB_DISPATCH_TOKEN: token ?? undefined }
  return env
}

function fetcherOf(status = 204, body = '') {
  const calls: { url: string; method: string | undefined; auth: string | null; accept: string | null; version: string | null; ua: string | null; body: unknown }[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers)
    calls.push({
      url: String(url),
      method: init?.method,
      auth: h.get('Authorization'),
      accept: h.get('Accept'),
      version: h.get('X-GitHub-Api-Version'),
      ua: h.get('User-Agent'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    })
    return new Response(status === 204 ? null : body, { status })
  }) as typeof fetch
  return { f, calls }
}

describe('解析ジョブの起動の時間帯（analysisSlotStart）', () => {
  it('22:45・10:45（日本時間）から15分のうちだけ、その時間帯の始まりを返す', () => {
    expect(analysisSlotStart(Date.UTC(2026, 9, 31, 13, 45))).toBe(Date.UTC(2026, 9, 31, 13, 45))
    expect(analysisSlotStart(Date.UTC(2026, 9, 31, 13, 59, 59))).toBe(Date.UTC(2026, 9, 31, 13, 45))
    expect(analysisSlotStart(Date.UTC(2026, 9, 31, 1, 50))).toBe(Date.UTC(2026, 9, 31, 1, 45))
    expect(analysisSlotStart(Date.UTC(2026, 9, 31, 13, 44, 59))).toBeNull()
    expect(analysisSlotStart(Date.UTC(2026, 9, 31, 14, 0))).toBeNull()
    expect(analysisSlotStart(HOURLY)).toBeNull()
  })
})

describe('workflow_dispatch を投げる（dispatchWorkflow）', () => {
  it('AssistTools の main を起動する。204 なら成功', async () => {
    const net = fetcherOf()
    expect(await dispatchWorkflow('ghtok', ANALYSIS_WORKFLOW, net.f)).toBeNull()
    expect(net.calls).toEqual([
      {
        url: 'https://api.github.com/repos/Sekai-Master/AssistTools/actions/workflows/border-analysis.yml/dispatches',
        method: 'POST',
        auth: 'Bearer ghtok',
        // GitHub の API は User-Agent が無いと 403 を返す
        accept: 'application/vnd.github+json',
        version: '2022-11-28',
        ua: 'sekaimaster-border/1.0 (+https://sekaimaster.pages.dev)',
        body: { ref: 'main' },
      },
    ])
  })

  it('失敗の応答・通信の失敗は理由を返す（投げない）', async () => {
    expect(await dispatchWorkflow('ghtok', ANALYSIS_WORKFLOW, fetcherOf(403, '{"message":"Resource not accessible"}').f)).toBe(
      'border-analysis.yml の起動が 403（{"message":"Resource not accessible"}）',
    )
    const down = (async () => {
      throw new Error('network down')
    }) as typeof fetch
    expect(await dispatchWorkflow('ghtok', ANALYSIS_WORKFLOW, down)).toBe('border-analysis.yml を起動できなかった（network down）')
  })

  /**
   * #311: GitHub が応答しないまま見回り（5 分ごと）を握り続けないよう、時間切れを付ける。
   * 時間切れは通信の失敗と同じく理由を返す（次の見回りでもう一度）
   */
  it('時間切れの signal を付けて投げ、時間切れなら理由を返す', async () => {
    let signal: AbortSignal | null | undefined
    const spy = (async (_url: string | URL | Request, init?: RequestInit) => {
      signal = init?.signal
      return new Response(null, { status: 204 })
    }) as typeof fetch
    expect(await dispatchWorkflow('ghtok', ANALYSIS_WORKFLOW, spy)).toBeNull()
    expect(signal).toBeInstanceOf(AbortSignal)

    const hang = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as typeof fetch
    expect(await dispatchWorkflow('ghtok', ANALYSIS_WORKFLOW, hang, 20)).toMatch(/^border-analysis\.yml を起動できなかった（/)
  })
})

describe('解析ジョブを起動する（runAnalysisDispatch）', () => {
  it('時間帯の最初の見回りで1回だけ起動し、同じ時間帯の次の見回りでは起動しない', async () => {
    const env = envOf()
    const net = fetcherOf()
    expect(await runAnalysisDispatch(env, NIGHT, net.f)).toEqual({ status: 'dispatched', workflow: ANALYSIS_WORKFLOW })
    expect(await runAnalysisDispatch(env, NIGHT + 5 * M, net.f)).toEqual({ status: 'idle' })
    expect(net.calls).toHaveLength(1)
    // 翌朝の時間帯ではまた起動する
    expect(await runAnalysisDispatch(env, NIGHT + 12 * H, net.f)).toEqual({ status: 'dispatched', workflow: ANALYSIS_WORKFLOW })
    expect(net.calls).toHaveLength(2)
  })

  it('起動に失敗したら残さず、同じ時間帯の次の見回りでもう一度起動する', async () => {
    const env = envOf()
    expect(await runAnalysisDispatch(env, NIGHT, fetcherOf(502, 'bad gateway').f)).toEqual({ status: 'skip', reason: 'border-analysis.yml の起動が 502（bad gateway）' })
    const net = fetcherOf()
    expect(await runAnalysisDispatch(env, NIGHT + 5 * M, net.f)).toEqual({ status: 'dispatched', workflow: ANALYSIS_WORKFLOW })
  })

  it('時間帯の外は何もしない（D1 も読まない）。鍵が無ければ起動しない', async () => {
    // D1 に触ったら落ちる env（ふだんの見回りで D1 を読まないことの確認。CPU 10ms の枠）
    const noDb = { ...envOf(), DB: new Proxy({} as D1Database, { get: () => { throw new Error('D1 を読んだ') } }) }
    const net = fetcherOf()
    expect(await runAnalysisDispatch(noDb, HOURLY, net.f)).toEqual({ status: 'idle' })
    expect(await runScheduleDispatch(noDb, HOURLY + 5 * M, net.f)).toEqual({ status: 'idle' })
    expect(await runAnalysisDispatch(envOf(null), NIGHT, net.f)).toEqual({ status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' })
    expect(net.calls).toHaveLength(0)
  })
})

describe('日程の取り込みを起動する（runScheduleDispatch）', () => {
  it('これから始まる回が events に無く、開催もしていなければ、毎時0〜4分に起動する', async () => {
    const env = envOf()
    // 222 は 10/30 20:59（日本時間）に終わった。223 はまだ events に無い（10/31 の実際の状態）
    await upsertEvents(env.DB, [event(222, Date.UTC(2026, 9, 26, 6), 102)])
    const net = fetcherOf()
    expect(await runScheduleDispatch(env, HOURLY, net.f)).toEqual({ status: 'dispatched', workflow: SCHEDULE_WORKFLOW })
    expect(net.calls[0].url).toBe('https://api.github.com/repos/Sekai-Master/AssistTools/actions/workflows/border-schedule.yml/dispatches')
    // 毎時5分以降は起動しない
    expect(await runScheduleDispatch(env, HOURLY + 5 * M, net.f)).toEqual({ status: 'idle' })
    expect(net.calls).toHaveLength(1)
  })

  it('これから始まる回が events に入ったら止まる', async () => {
    const env = envOf()
    await upsertEvents(env.DB, [event(222, Date.UTC(2026, 9, 26, 6), 102), event(223, Date.UTC(2026, 9, 31, 6), 198)])
    const net = fetcherOf()
    expect(await runScheduleDispatch(env, Date.UTC(2026, 9, 31, 3, 0, 20), net.f)).toEqual({ status: 'idle' })
    expect(net.calls).toHaveLength(0)
  })

  it('開催中は終了まで24時間を切ってから起動する', async () => {
    const env = envOf()
    const start = Date.UTC(2026, 9, 31, 6)
    await upsertEvents(env.DB, [event(223, start, 198)])
    const end = start + 198 * H
    const net = fetcherOf()
    expect(await runScheduleDispatch(env, end - 30 * H + 20_000, net.f)).toEqual({ status: 'idle' })
    expect(await runScheduleDispatch(env, end - 23 * H + 20_000, net.f)).toEqual({ status: 'dispatched', workflow: SCHEDULE_WORKFLOW })
  })

  it('鍵が無ければ起動しない', async () => {
    const env = envOf(null)
    const net = fetcherOf()
    expect(await runScheduleDispatch(env, HOURLY, net.f)).toEqual({ status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' })
    expect(net.calls).toHaveLength(0)
  })
})

/** 架空の日（2030-01-15）の日本時間 h:m:s */
const jst = (h: number, m = 0, s = 0) => Date.UTC(2030, 0, 15, h - 9, m, s)

describe('時間帯の始まり（slotStartIn）', () => {
  it('UTC の日付をまたぐ時間帯も拾う（23:55 からの15分は、翌日の 0:05 でも前日の 23:55 を返す）', () => {
    const slots = [[23, 55]] as const
    expect(slotStartIn(Date.UTC(2030, 0, 16, 0, 5), slots, 15 * M)).toBe(Date.UTC(2030, 0, 15, 23, 55))
    expect(slotStartIn(Date.UTC(2030, 0, 16, 0, 10), slots, 15 * M)).toBeNull()
  })
})

describe('カード・イベントの取り込みの起動の時間帯（cardRefreshSlotStart）', () => {
  it('0:05・12:05・15:05・20:05・21:05（日本時間）から15分のうちだけ、その時間帯の始まりを返す', () => {
    for (const [h, m] of [
      [0, 5],
      [12, 5],
      [15, 5],
      [20, 5],
      [21, 5],
    ]) {
      expect(cardRefreshSlotStart(jst(h, m))).toBe(jst(h, m))
      expect(cardRefreshSlotStart(jst(h, m + 14, 59))).toBe(jst(h, m))
      expect(cardRefreshSlotStart(jst(h, m) - 1000)).toBeNull()
      expect(cardRefreshSlotStart(jst(h, m + 15))).toBeNull()
    }
    // 12:00 ちょうど（ガチャの開始の瞬間）はまだ起動しない。先読みしない
    expect(cardRefreshSlotStart(jst(12))).toBeNull()
    expect(cardRefreshSlotStart(jst(9, 5))).toBeNull()
  })

  it('昼の時刻は1つの定数（CARD_MIDDAY_SLOT_JST）から作る', () => {
    expect(CARD_MIDDAY_SLOT_JST).toEqual([12, 5])
    const [h, m] = CARD_MIDDAY_SLOT_JST
    expect(CARD_REFRESH_SLOTS_UTC).toContainEqual([(h + 15) % 24, m])
  })
})

describe('カード・イベントの取り込みを起動する（runCardRefreshDispatch）', () => {
  it('時間帯の最初の見回りで1回だけ refresh-card-data.yml を起動し、同じ時間帯の次の見回りでは起動しない', async () => {
    const env = envOf()
    const net = fetcherOf()
    expect(await runCardRefreshDispatch(env, jst(12, 5, 20), net.f)).toEqual({ status: 'dispatched', workflow: CARD_REFRESH_WORKFLOW })
    expect(await runCardRefreshDispatch(env, jst(12, 10, 20), net.f)).toEqual({ status: 'idle' })
    expect(net.calls).toHaveLength(1)
    expect(net.calls[0].url).toBe('https://api.github.com/repos/Sekai-Master/AssistTools/actions/workflows/refresh-card-data.yml/dispatches')
    expect(net.calls[0].body).toEqual({ ref: 'main' })
    // 次の時間帯（15:05）ではまた起動する
    expect(await runCardRefreshDispatch(env, jst(15, 5, 20), net.f)).toEqual({ status: 'dispatched', workflow: CARD_REFRESH_WORKFLOW })
    expect(net.calls).toHaveLength(2)
  })

  it('起動に失敗したら残さず、同じ時間帯の次の見回りでもう一度起動する', async () => {
    const env = envOf()
    expect(await runCardRefreshDispatch(env, jst(0, 5, 20), fetcherOf(502, 'bad gateway').f)).toEqual({
      status: 'skip',
      reason: 'refresh-card-data.yml の起動が 502（bad gateway）',
    })
    const net = fetcherOf()
    expect(await runCardRefreshDispatch(env, jst(0, 10, 20), net.f)).toEqual({ status: 'dispatched', workflow: CARD_REFRESH_WORKFLOW })
  })

  it('起動の時刻は解析ジョブとは別の kv（dispatch:cards）に残す', async () => {
    const env = envOf()
    await runCardRefreshDispatch(env, jst(20, 5, 20), fetcherOf().f)
    expect(await kvGet(env.DB, 'dispatch:cards')).toBe(String(jst(20, 5, 20)))
    expect(await kvGet(env.DB, 'dispatch:analysis')).toBeNull()
  })

  it('時間帯の外は何もしない（D1 も読まない）。鍵が無ければ起動しない', async () => {
    const noDb = { ...envOf(), DB: new Proxy({} as D1Database, { get: () => { throw new Error('D1 を読んだ') } }) }
    const net = fetcherOf()
    expect(await runCardRefreshDispatch(noDb, jst(13, 0, 20), net.f)).toEqual({ status: 'idle' })
    expect(await runCardRefreshDispatch(noDb, jst(12, 0, 20), net.f)).toEqual({ status: 'idle' })
    expect(await runCardRefreshDispatch(envOf(null), jst(15, 5, 20), net.f)).toEqual({ status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' })
    expect(net.calls).toHaveLength(0)
  })
})

describe('楽曲データの取り込みの起動の時間帯（musicRefreshSlotStart）', () => {
  it('3:15・15:15・22:15（日本時間）から15分のうちだけ、その時間帯の始まりを返す', () => {
    for (const [h, m] of [
      [3, 15],
      [15, 15],
      [22, 15],
    ]) {
      expect(musicRefreshSlotStart(jst(h, m))).toBe(jst(h, m))
      expect(musicRefreshSlotStart(jst(h, m + 14, 59))).toBe(jst(h, m))
      expect(musicRefreshSlotStart(jst(h, m) - 1000)).toBeNull()
      expect(musicRefreshSlotStart(jst(h, m + 15))).toBeNull()
    }
    // 15:00 ちょうど（曲の公開の瞬間）とカードの時刻（15:05）ではまだ起動しない
    expect(musicRefreshSlotStart(jst(15))).toBeNull()
    expect(musicRefreshSlotStart(jst(15, 5))).toBeNull()
  })
})

describe('楽曲データの取り込みを起動する（runMusicRefreshDispatch）', () => {
  it('時間帯の最初の見回りで1回だけ refresh-music-data.yml を起動し、同じ時間帯の次の見回りでは起動しない', async () => {
    const env = envOf()
    const net = fetcherOf()
    expect(await runMusicRefreshDispatch(env, jst(15, 15, 20), net.f)).toEqual({ status: 'dispatched', workflow: MUSIC_REFRESH_WORKFLOW })
    expect(await runMusicRefreshDispatch(env, jst(15, 20, 20), net.f)).toEqual({ status: 'idle' })
    expect(net.calls).toHaveLength(1)
    expect(net.calls[0].url).toBe('https://api.github.com/repos/Sekai-Master/AssistTools/actions/workflows/refresh-music-data.yml/dispatches')
    expect(net.calls[0].body).toEqual({ ref: 'main' })
    expect(await runMusicRefreshDispatch(env, jst(22, 15, 20), net.f)).toEqual({ status: 'dispatched', workflow: MUSIC_REFRESH_WORKFLOW })
    expect(net.calls).toHaveLength(2)
  })

  it('起動に失敗したら残さず、同じ時間帯の次の見回りでもう一度起動する', async () => {
    const env = envOf()
    expect(await runMusicRefreshDispatch(env, jst(3, 15, 20), fetcherOf(502, 'bad gateway').f)).toEqual({
      status: 'skip',
      reason: 'refresh-music-data.yml の起動が 502（bad gateway）',
    })
    const net = fetcherOf()
    expect(await runMusicRefreshDispatch(env, jst(3, 20, 20), net.f)).toEqual({ status: 'dispatched', workflow: MUSIC_REFRESH_WORKFLOW })
  })

  it('起動の時刻はカードとは別の kv（dispatch:music）に残し、同じ 15 時台でもカードと楽曲はそれぞれ起動する', async () => {
    const env = envOf()
    const net = fetcherOf()
    expect(await runCardRefreshDispatch(env, jst(15, 5, 20), net.f)).toEqual({ status: 'dispatched', workflow: CARD_REFRESH_WORKFLOW })
    expect(await runMusicRefreshDispatch(env, jst(15, 15, 20), net.f)).toEqual({ status: 'dispatched', workflow: MUSIC_REFRESH_WORKFLOW })
    expect(await kvGet(env.DB, 'dispatch:music')).toBe(String(jst(15, 15, 20)))
    expect(await kvGet(env.DB, 'dispatch:cards')).toBe(String(jst(15, 5, 20)))
  })

  it('時間帯の外は何もしない（D1 も読まない）。鍵が無ければ起動しない', async () => {
    const noDb = { ...envOf(), DB: new Proxy({} as D1Database, { get: () => { throw new Error('D1 を読んだ') } }) }
    const net = fetcherOf()
    expect(await runMusicRefreshDispatch(noDb, jst(12, 5, 20), net.f)).toEqual({ status: 'idle' })
    expect(await runMusicRefreshDispatch(noDb, jst(3, 13, 20), net.f)).toEqual({ status: 'idle' })
    expect(await runMusicRefreshDispatch(envOf(null), jst(22, 15, 20), net.f)).toEqual({ status: 'skip', reason: 'GITHUB_DISPATCH_TOKEN が無い' })
    expect(net.calls).toHaveLength(0)
  })
})
