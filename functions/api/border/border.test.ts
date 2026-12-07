/**
 * /api/border（Pages Functions）のエッジキャッシュ。
 *
 * ★ Functions はエッジのキャッシュより前に走るので、caches.default に置かないと 2 回目以降も毎回 D1 を読む（監査 A-C1）。
 *   ここでは caches.default を Map で差し替え、同じパスの 2 回目が D1 に行かないことと、置く秒数を確かめる。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet } from './[[path]].ts'

const ORIGIN = 'https://sekaimaster.pages.dev'

/** caches.default の代わり。置いた応答の Cache-Control も見る */
function fakeCache() {
  const store = new Map<string, Response>()
  return {
    store,
    match: vi.fn(async (req: Request) => store.get(req.url)?.clone()),
    put: vi.fn(async (req: Request, res: Response) => {
      store.set(req.url, res.clone())
    }),
  }
}

/**
 * D1 の代わり。kv の行（k → v の JSON）だけを持ち、ほかの表は空。prepare の呼ばれた回数を数える。
 * ★ functions/ は Workers の型で検査する（npm run typecheck:border）ので、node:sqlite の d1shim は使わない
 */
function fakeDb(kv: Record<string, unknown> = {}) {
  let calls = 0
  const db = {
    prepare: (sql: string) => {
      calls++
      let args: unknown[] = []
      const stmt = {
        bind: (...a: unknown[]) => {
          args = a
          return stmt
        },
        first: async () => {
          if (sql.includes('FROM kv') && typeof args[0] === 'string' && args[0] in kv) return { v: JSON.stringify(kv[args[0]]) }
          return null
        },
        all: async () => ({ results: [] }),
      }
      return stmt
    },
  } as unknown as D1Database
  return { db, calls: () => calls }
}

const CURRENT = { current: { event: { id: 1, name: 'x', asset: null }, ranks: [] } }

async function get(path: string, db: D1Database | undefined) {
  const pending: Promise<unknown>[] = []
  const ctx = {
    request: new Request(`${ORIGIN}/api/border${path}`),
    env: { BORDER_DB: db },
    waitUntil: (p: Promise<unknown>) => pending.push(p),
  }
  const res = await (onRequestGet as unknown as (c: typeof ctx) => Promise<Response>)(ctx)
  await Promise.all(pending)
  return res
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('/api/border のエッジキャッシュ', () => {
  it('同じパスの 2 回目は D1 を読まず、中身とブラウザ向けの Cache-Control は 1 回目と同じ', async () => {
    const cache = fakeCache()
    vi.stubGlobal('caches', { default: cache })
    const { db, calls } = fakeDb(CURRENT)

    const first = await get('/current', db)
    const afterFirst = calls()
    const second = await get('/current', db)

    expect(afterFirst).toBeGreaterThan(0)
    expect(calls()).toBe(afterFirst)
    expect(await second.json()).toEqual(await first.json())
    expect(second.headers.get('Cache-Control')).toBe(first.headers.get('Cache-Control'))
    expect(first.headers.get('X-Border-Cache')).toBe('MISS')
    expect(second.headers.get('X-Border-Cache')).toBe('HIT')
  })

  it('クエリを付けても同じ鍵（D1 まで素通しされない）', async () => {
    const cache = fakeCache()
    vi.stubGlobal('caches', { default: cache })
    const { db, calls } = fakeDb(CURRENT)

    await get('/current', db)
    const afterFirst = calls()
    await get('/current?bust=123', db)

    expect(calls()).toBe(afterFirst)
    expect([...cache.store.keys()]).toEqual([`${ORIGIN}/api/border/current`])
  })

  it('置く秒数は応答の性質ごと（current 5 分・track-record 10 分・history 5 分・形は上限 1 時間。finals は置かない）', async () => {
    const cache = fakeCache()
    vi.stubGlobal('caches', { default: cache })
    const { db } = fakeDb({ ...CURRENT, finals: { events: [] } })

    for (const p of ['/current', '/track-record', '/finals', '/events/223/history', '/events/223/shape']) await get(p, db)

    const ttl = (p: string) => cache.store.get(`${ORIGIN}/api/border${p}`)?.headers.get('Cache-Control')
    expect(ttl('/current')).toBe('public, max-age=300')
    expect(ttl('/track-record')).toBe('public, max-age=600')
    // 終了 20 分後の投稿のリンクから開いて新しい回が出るよう、ブラウザの 5 分だけにする
    expect(ttl('/finals')).toBeUndefined()
    expect(ttl('/events/223/history')).toBe('public, max-age=300')
    // 順位のそろっていない回はブラウザも 5 分なので、エッジも 5 分
    expect(ttl('/events/223/shape')).toBe('public, max-age=300')
  })

  it('404 と 500 は置かない', async () => {
    const cache = fakeCache()
    vi.stubGlobal('caches', { default: cache })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = fakeDb()

    expect((await get('/current', db)).status).toBe(404) // まだ current が無い
    expect((await get('/nope', db)).status).toBe(404)
    const broken = { prepare: () => { throw new Error('D1 が落ちた') } } as unknown as D1Database
    expect((await get('/track-record', broken)).status).toBe(500)

    expect(cache.put).not.toHaveBeenCalled()
  })

  it('waitUntil がその場で投げても、応答は 200 で返す', async () => {
    vi.stubGlobal('caches', { default: fakeCache() })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = fakeDb(CURRENT)
    const ctx = {
      request: new Request(`${ORIGIN}/api/border/current`),
      env: { BORDER_DB: db },
      waitUntil: () => {
        throw new Error('waitUntil down')
      },
    }
    const res = await (onRequestGet as unknown as (c: typeof ctx) => Promise<Response>)(ctx)
    expect(res.status).toBe(200)
  })

  it('キャッシュが読めなくても D1 から返す', async () => {
    vi.stubGlobal('caches', {
      default: {
        match: async () => {
          throw new Error('cache down')
        },
        put: async () => {
          throw new Error('cache down')
        },
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = fakeDb(CURRENT)

    const res = await get('/current', db)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { event: { id: number } }).event.id).toBe(1)
  })
})
