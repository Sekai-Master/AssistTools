/**
 * Claude API（Messages）を依存パッケージなしで呼ぶ。GitHub Actions のジョブから使う（Node で .ts をそのまま動かす）。
 *
 * - 鍵は ANTHROPIC_API_KEY（GitHub の Secrets）。**無ければ呼ばない**（呼ぶ側が hasKey で確かめて飛ばす）
 * - 費用は Max プランの毎月の API クレジット（2026-10〜、月 $100・繰り越し無し）から出る。
 *   使い切っても買い足しのクレジットに流れないよう、Console で自動チャージを切ってある前提
 * - ★ 鍵とプロンプトの中身はログに出さない。出すのは使ったトークン数だけ（Actions のログは公開）
 */
/** 既定のモデル（一次診断・X の自動投稿・一言解説）。呼び出しごとに Ask.model で替えられる */
export const MODEL = 'claude-sonnet-5'
const ENDPOINT = 'https://api.anthropic.com/v1/messages'
/**
 * ★ Sonnet 5 は thinking が既定で動き、考えたトークンも max_tokens に数える（公式「On Claude Sonnet 5, where thinking
 *   is on by default」、platform.claude.com/docs/en/build-with-claude/thinking、2026-10-10 に確認）。
 *   max_tokens が小さいと考えるだけで使い切って本文が空になる（219 の改善案が 2500 で空だった）。
 *   呼ぶ側の maxTokens は「考える分＋本文」で決め、長く考えても切れないよう待ち時間も長めに取る
 */
const TIMEOUT_MS = 360_000
/**
 * ★ 長く考えさせる呼び出しは stream で受ける。Node の fetch（undici）は応答の頭を 300 秒しか待たないので、
 *   非ストリーミングで 5 分を超えて考えると、こちらの TIMEOUT_MS より先に切れる。stream なら頭はすぐ返り、
 *   考えている間も ping が届く
 */
const STREAM_TIMEOUT_MS = 1_200_000

/** server-side fallback（拒否されたとき別のモデルで答え直す）を付けるモデル。2026-12 の公式の案内で既定に入れる対象 */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export function hasKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY)
}

export interface Ask {
  /** ログに出す呼び出しの名前（中身は出さない） */
  label: string
  system: string
  user: string
  maxTokens: number
  /** 省略時は MODEL */
  model?: string
  /** 考える深さ（output_config.effort）。省略時はモデルの既定（Opus 5.5 は medium なので、上げたいなら必ず書く） */
  effort?: Effort
  /** stream で受ける（長く考える呼び出し用） */
  stream?: boolean
}

interface MessagesResponse {
  content?: JsonBlock[]
  model?: string
  stop_reason?: string
  usage?: { input_tokens?: number; output_tokens?: number }
  error?: { type?: string }
}

interface Outcome {
  text: string
  stopReason?: string
  inputTokens?: number
  outputTokens?: number
  /** 応答の model（fallback で替わったときは替わった先） */
  model?: string
  /** fallback が起きたときの替わった先 */
  fellBackTo?: string
  /** 読めなかった SSE の出来事の数（あれば失敗にする） */
  badEvents: number
}

/** 最後まで書けたとみなす止まり方。ほか（max_tokens・refusal・context の上限など）は使わない */
const DONE_STOPS = new Set(['end_turn', 'stop_sequence'])

export function requestBody(a: Ask): Record<string, unknown> {
  const model = a.model ?? MODEL
  return {
    model,
    max_tokens: a.maxTokens,
    system: a.system,
    messages: [{ role: 'user', content: a.user }],
    ...(a.effort ? { output_config: { effort: a.effort } } : {}),
    ...(a.stream ? { stream: true } : {}),
    ...(FALLBACK_MODELS.has(model) ? { fallbacks: 'default' } : {}),
  }
}

function headers(key: string, model: string): Record<string, string> {
  return {
    'x-api-key': key,
    'anthropic-version': '2023-06-01',
    'content-type': 'application/json',
    ...(FALLBACK_MODELS.has(model) ? { 'anthropic-beta': FALLBACK_BETA } : {}),
  }
}

export async function askClaude(a: Ask, fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('ANTHROPIC_API_KEY が無い')
  const model = a.model ?? MODEL
  const limit = a.stream ? STREAM_TIMEOUT_MS : TIMEOUT_MS
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), limit)
  const started = Date.now()
  const out: Outcome = { text: '', badEvents: 0 }
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: headers(key, model),
      body: JSON.stringify(requestBody(a)),
      signal: ctrl.signal,
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as MessagesResponse | null
      // 失敗の文面には状態と種類だけ載せる（鍵や本文は載せない）
      throw new Error(`Claude API ${res.status}${body?.error?.type ? ` (${body.error.type})` : ''}`)
    }
    if (a.stream) await readStream(res, out)
    else await readJson(res, out)
    return finish(a, out)
  } catch (e) {
    if (ctrl.signal.aborted) {
      // 打ち切ったときも、どこまで進んでいたかを残す（打ち切りの中身が「aborted」だけにならないように）
      const sec = Math.round((Date.now() - started) / 1000)
      console.log(`[claude] ${a.label}: ${sec} 秒で時間切れ・入力 ${out.inputTokens ?? '?'}・届いた本文 ${[...out.text].length} 字`)
      throw new Error(`Claude API の応答が ${Math.round(limit / 60_000)} 分で時間切れ`)
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

interface JsonBlock {
  type?: string
  text?: string
  to?: { model?: string }
}

async function readJson(res: Response, out: Outcome): Promise<void> {
  const body = (await res.json().catch(() => null)) as MessagesResponse | null
  const blocks = body?.content ?? []
  // fallback の印より前は、断られた側の書きかけ。印の後だけを使う
  let from = 0
  blocks.forEach((b, i) => {
    if (b?.type === 'fallback') {
      from = i + 1
      if (typeof b.to?.model === 'string') out.fellBackTo = b.to.model
    }
  })
  out.text = blocks
    .slice(from)
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('')
  out.stopReason = body?.stop_reason
  out.inputTokens = body?.usage?.input_tokens
  out.outputTokens = body?.usage?.output_tokens
  if (typeof body?.model === 'string') out.model = body.model
}

/** SSE を読み、text の差分だけを集める（thinking の差分は捨てる） */
export async function readStream(res: Response, out: Outcome): Promise<void> {
  if (!res.body) throw new Error('Claude API の応答に本文が無い')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buf = (buf + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n')
      let cut: number
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        applyEvent(out, buf.slice(0, cut))
        buf = buf.slice(cut + 2)
      }
      if (done) break
    }
    if (buf.trim()) applyEvent(out, buf)
  } catch (e) {
    await reader.cancel().catch(() => undefined)
    throw e
  }
}

function applyEvent(out: Outcome, raw: string): void {
  const data = raw
    .split('\n')
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .join('')
  if (!data) return
  let ev: Record<string, unknown>
  try {
    ev = JSON.parse(data) as Record<string, unknown>
  } catch {
    out.badEvents += 1
    return
  }
  const type = ev.type
  if (type === 'error') {
    const t = (ev.error as { type?: unknown } | undefined)?.type
    throw new Error(`Claude API の stream が失敗${typeof t === 'string' ? ` (${t})` : ''}`)
  }
  if (type === 'message_start') {
    const m = ev.message as { usage?: { input_tokens?: unknown }; model?: unknown } | undefined
    if (typeof m?.usage?.input_tokens === 'number') out.inputTokens = m.usage.input_tokens
    if (typeof m?.model === 'string') out.model = m.model
  } else if (type === 'content_block_start') {
    const b = ev.content_block as JsonBlock | undefined
    if (b?.type === 'fallback') {
      // 途中で断られて別のモデルが続きを書く。断られた側の書きかけは捨て、印の後から集め直す
      out.text = ''
      if (typeof b.to?.model === 'string') {
        out.fellBackTo = b.to.model
        out.model = b.to.model
      }
    }
  } else if (type === 'content_block_delta') {
    const d = ev.delta as { type?: unknown; text?: unknown } | undefined
    if (d?.type === 'text_delta' && typeof d.text === 'string') out.text += d.text
  } else if (type === 'message_delta') {
    const d = ev.delta as { stop_reason?: unknown } | undefined
    if (typeof d?.stop_reason === 'string') out.stopReason = d.stop_reason
    const u = ev.usage as { output_tokens?: unknown } | undefined
    if (typeof u?.output_tokens === 'number') out.outputTokens = u.output_tokens
  }
}

function finish(a: Ask, out: Outcome): string {
  const text = out.text.trim()
  const asked = a.model ?? MODEL
  const served = out.fellBackTo ?? (out.model && !out.model.startsWith(asked) ? out.model : undefined)
  console.log(
    `[claude] ${a.label}: 入力 ${out.inputTokens ?? '?'}・出力 ${out.outputTokens ?? '?'} トークン・止まり方 ${out.stopReason ?? '?'}${served ? `・答えたモデル ${served}` : ''}`,
  )
  if (out.badEvents > 0) throw new Error(`Claude API の stream に読めない出来事が ${out.badEvents} 件あった（本文が欠けている恐れ）`)
  // stream で止まり方が届かないのは、途中で閉じられた印。書きかけを使わない
  if (a.stream && !out.stopReason) throw new Error('Claude API の stream が途中で終わった（止まり方が届かない）')
  if (out.stopReason === 'refusal') throw new Error('Claude API が答えるのを断った（refusal）')
  if (!text) {
    throw new Error(out.stopReason === 'max_tokens' ? `考える段階で上限（max_tokens ${a.maxTokens}）に達して本文が無い` : 'Claude API の応答に文が無い')
  }
  // 本文の途中で上限に達したものは使わない（途中で切れた文を出さない）
  if (out.stopReason === 'max_tokens') throw new Error(`本文の途中で上限（max_tokens ${a.maxTokens}）に達した`)
  // ほかの打ち切り（context の上限など）も使わない。非 stream で止まり方が無いものは従来どおり通す
  if (out.stopReason && !DONE_STOPS.has(out.stopReason)) throw new Error(`Claude API の応答が打ち切られた（${out.stopReason}）`)
  return text
}
