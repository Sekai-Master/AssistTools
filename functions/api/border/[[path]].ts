/**
 * /api/border/* — ボーダー予測の読み出し（Cloudflare Pages Functions）。
 *
 * 画面（src/pages/border）はここを同一オリジンで読む。workers.dev を直接叩かせないのは、
 * 「ページを開いただけで外部のサーバーに接続しない」（プライバシーポリシー第5項）を守るため。
 * 中身は Worker と共通（workers/border/src/public.ts）で、D1 はプロジェクト設定のバインディング BORDER_DB。
 *
 * ★ Functions はエッジのキャッシュより前に走る（Cache-Control を付けても、2 回目以降の要求も毎回ここに来る）。
 *   D1 の読み取り（無料枠はアカウントで共有）と CPU を減らすため、caches.default に応答を置いて使い回す
 *  （2026-12-07 の監査 A-C1）。Functions の起動回数そのものは減らない。
 *   置くのはこのサイトの入口だけ。Worker（workers.dev）の /v1/border は解析ジョブが書いた直後に読み直す
 *  （scripts/border/analyze.ts の track-record）ので、そちらには置かない。
 */
import { publicBorderResponse } from '../../../workers/border/src/public.ts'

interface Env {
  BORDER_DB?: D1Database
}

/** caches.default のうち使う部分（試験で差し替える） */
export type EdgeCache = Pick<Cache, 'match' | 'put'>

/** キャッシュに置いた応答に、ブラウザ向けの元の Cache-Control を退避しておく見出し */
const CLIENT_CC = 'X-Client-Cache-Control'
/** 当たったかどうか（デプロイ後の確かめ用。Functions の応答には cf-cache-status が付かない） */
export const CACHE_STATUS = 'X-Border-Cache'

/** 形（/events/{id}/shape）をエッジに置く上限。ブラウザには 1 日返す回もあるが、エッジは消し直せないので短めに */
const SHAPE_EDGE_MAX = 3_600

function maxAgeOf(res: Response): number | null {
  const m = /max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')
  return m ? Number(m[1]) : null
}

/**
 * エッジに置く秒数。null なら置かない。応答の性質ごとに短く取る。
 * - current: Worker が :05・:35 に組み直す。古くても 5 分
 * - upcoming: 今の回が終わると次の回に替わる。ブラウザと同じ 5 分
 * - track-record: 解析ジョブ（1 日 2 回）が答え合わせを足す。10 分
 * - finals: 置かない。終了 15 分後に Worker が回を足し、20 分後の投稿のリンクから開かれる（#159）。ブラウザの 5 分だけで間が埋まっていて、
 *   エッジの分を足すと新しい回が出るのが投稿に遅れうる。読むのも kv の 1 行だけ
 * - history: 30 分ごとに 1 点増える。5 分
 * - shape: 応答の max-age（6 順位そろえば 1 日、欠けていれば 5 分）を、上限 1 時間で
 */
export function edgeTtl(path: string, res: Response): number | null {
  if (res.status !== 200) return null
  switch (path) {
    case '/current':
    case '/upcoming':
      return 300
    case '/track-record':
      return 600
  }
  if (/^\/events\/\d+\/history$/.test(path)) return 300
  if (/^\/events\/\d+\/shape$/.test(path)) {
    const age = maxAgeOf(res)
    return age == null ? null : Math.min(age, SHAPE_EDGE_MAX)
  }
  return null
}

/**
 * キャッシュにあればそれを、無ければ compute の結果を返す（置けるものは置く）。
 * ★ 鍵はオリジン＋パスだけ。クエリを付けて D1 まで素通しされないようにする（public.ts もクエリを見ない）。
 * ★ キャッシュが壊れていても D1 から返す（読めない・置けないで画面を落とさない）。
 */
export async function withEdgeCache(
  request: Request,
  path: string,
  cache: EdgeCache,
  waitUntil: (p: Promise<unknown>) => void,
  compute: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url)
  const key = new Request(`${url.origin}${url.pathname}`, { method: 'GET' })

  try {
    const hit = await cache.match(key)
    if (hit) {
      const headers = new Headers(hit.headers)
      const cc = headers.get(CLIENT_CC)
      if (cc) headers.set('Cache-Control', cc)
      headers.delete(CLIENT_CC)
      headers.set(CACHE_STATUS, 'HIT')
      // ★ キャッシュが付ける Age はそのまま返す。ブラウザは max-age から Age を引くので、エッジとブラウザの古さが足し算にならない
      //  （手元の Miniflare で、当たった応答に Age が付くことを確かめた）
      return new Response(hit.body, { status: hit.status, headers })
    }
  } catch (err) {
    console.error('border api: キャッシュを読めなかった', path, err)
  }

  const res = await compute()
  const ttl = edgeTtl(path, res)
  if (ttl == null || ttl <= 0) return res

  const body = await res.text()
  const stored = new Headers(res.headers)
  stored.set(CLIENT_CC, res.headers.get('Cache-Control') ?? 'no-store')
  stored.set('Cache-Control', `public, max-age=${ttl}`)
  // ★ 置けなくても応答は返す（cache.put や waitUntil がその場で投げても 500 にしない）
  try {
    waitUntil(
      cache.put(key, new Response(body, { status: res.status, headers: stored })).catch((err: unknown) => {
        console.error('border api: キャッシュに置けなかった', path, err)
      }),
    )
  } catch (err) {
    console.error('border api: キャッシュに置けなかった', path, err)
  }
  const headers = new Headers(res.headers)
  headers.set(CACHE_STATUS, 'MISS')
  return new Response(body, { status: res.status, headers })
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context
  const db = env.BORDER_DB
  if (!db) return Response.json({ error: 'BORDER_DB が未設定' }, { status: 503 })
  const path = new URL(request.url).pathname.replace(/^\/api\/border/, '')
  try {
    return await withEdgeCache(request, path, caches.default, (p) => context.waitUntil(p), async () => {
      return (await publicBorderResponse(db, path)) ?? Response.json({ error: 'not found' }, { status: 404 })
    })
  } catch (err) {
    console.error('border api failed', path, err)
    return Response.json({ error: '内部エラー' }, { status: 500 })
  }
}
