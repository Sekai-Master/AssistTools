/**
 * ③ 一言解説 と ④ 改善案 を、答え合わせを書いた直後に動かす（scripts/border/analyze.ts から呼ぶ）。
 *
 * - ANTHROPIC_API_KEY が無ければ何もしない
 * - ここでの失敗は解析ジョブ全体を落とさない（呼ぶ側で受け止めてログに出すだけ）
 * - ③ は答え合わせの投稿を積んだイベントにだけ（終了から3日以内）。Discord と X の両方へ。答え合わせへの返信（ツリー）として出る（payload の replyTo）
 * - ④ は GitHub の Issue（ラベル model-proposal）。GH_TOKEN・GITHUB_REPOSITORY が要る
 */
import type { ModelSummary } from '../../workers/border/src/fit.ts'
import type { Report } from '../border/report.ts'
import { askClaude, hasKey, type Effort } from './client.ts'
import { sanitizeForIssue } from './diagnose.ts'
import { upsertIssue } from './github.ts'
import { INSIGHT_SYSTEM, PROPOSAL_SYSTEM, checkInsight, insightPayload, insightPost, insightUser, proposalUser, type InsightPayload } from './insight.ts'
import { buildMaterial, type ProposalContext } from './proposal-material.ts'

/**
 * ④ 改善案のモデルと考える深さ。イベントごとに 1 回しか呼ばないので、費用より考える量を取る（2026-12-07 Nori「振り返りの予算上げたい（モデルとトークン予算の両方）」）。
 * 11 月の実測は Sonnet 5 で入力 約1,600・出力 約3,000 トークン（上限 16,000 に届いていない）。上限を上げるだけでは変わらないので、
 * モデルと effort を上げ、上限は考える分が増えても切れない余白として取る。長く考えるので stream で受ける（client.ts）
 */
export const PROPOSAL_MODEL = 'claude-fable-5-2'
export const PROPOSAL_EFFORT: Effort = 'high'
export const PROPOSAL_MAX_TOKENS = 64_000

export interface InsightDeps {
  report: Report
  summary: ModelSummary
  /** 答え合わせの投稿を積んだか（積んでいなければ一言解説も積まない） */
  posted: boolean
  queue: (post: { id: string; eventId: number; kind: string; text: string; payload?: InsightPayload }) => Promise<unknown>
  say: (line: string) => void
  /**
   * 改善案の追加の材料を集める（proposal-sources.ts の gatherProposalContext）。改善案を作るときだけ、一言解説の後に呼ぶ。
   * 無い・失敗したときは材料なし（答え合わせとモデルの要約だけ）で改善案を作る
   */
  context?: () => Promise<ProposalContext>
}

/** 追加の材料を組み立てる。失敗しても null を返すだけ（改善案は材料なしで作る）。ログには節の名前と字数だけを出す（本文は出さない） */
async function proposalMaterial(d: InsightDeps): Promise<string | null> {
  if (!d.context) return null
  try {
    const built = buildMaterial(await d.context(), d.report.eventId)
    d.say(`- 改善案の材料: ${[...built.text].length}字（${built.sections.map((s) => `${s.title} ${s.chars}字${s.ok ? '' : '・作れず'}`).join('／')}）`)
    return built.text
  } catch (err) {
    d.say(`- 改善案の材料: 集められなかった（${err instanceof Error ? err.message : String(err)}）。答え合わせとモデルの要約だけで作る`)
    return null
  }
}

export async function addInsights(d: InsightDeps): Promise<void> {
  if (!hasKey()) {
    d.say('- Claude の補足: 鍵が無いので飛ばす')
    return
  }
  const { report } = d
  if (d.posted) {
    const facts = insightUser(report)
    const text = await askClaude({ label: `一言解説 ${report.eventId}`, system: INSIGHT_SYSTEM, user: facts, maxTokens: 4_000 })
    const bad = checkInsight(text, facts)
    const post = bad ? null : insightPost(report.name, text)
    if (post) {
      // 答え合わせへの返信（ツリー）にし、推移のグラフを付ける印（Bot が読む）
      await d.queue({ id: `${report.eventId}:insight`, eventId: report.eventId, kind: 'insight', text: post, payload: insightPayload(report.eventId) })
      d.say(`- 一言解説: 積んだ（${[...text].length}字）`)
    } else {
      // 弾いた文も残す（221 は文が残らず、何の数で弾かれたか推測するしかなかった）
      d.say(`- 一言解説: 型に合わないので積まない（${bad ?? '長すぎる'}）: ${text.replace(/\s+/g, ' ')}`)
    }
  }
  if (process.env.GH_TOKEN && process.env.GITHUB_REPOSITORY) {
    const material = await proposalMaterial(d)
    const body = await askClaude({ label: `改善案 ${report.eventId}`, system: PROPOSAL_SYSTEM, user: proposalUser(report, d.summary, material), maxTokens: PROPOSAL_MAX_TOKENS, model: PROPOSAL_MODEL, effort: PROPOSAL_EFFORT, stream: true })
    const url = await upsertIssue({
      title: `[モデル改善案] ${report.eventId} ${report.name}`,
      dedupePrefix: `[モデル改善案] ${report.eventId} `,
      label: 'model-proposal',
      body: [
        sanitizeForIssue(body),
        '',
        '---',
        `Claude（依頼したモデル ${PROPOSAL_MODEL}、effort ${PROPOSAL_EFFORT}。断られて別のモデルが答えたときは解析ジョブのログに出る）による改善案です。採るかどうかは scripts/border/research の入れ子の前向き検証で旧本番と比べて決めます（手順は docs/border-prediction.md の「改善の入れ方」）。1〜2回の外れだけを根拠に調整値を足さないでください。`,
      ].join('\n'),
    })
    d.say(`- 改善案: ${url}`)
  }
}
