/**
 * sekaimaster-border: ボーダーの収集・予測ログ・公開 API（AssistTools#128 / #129）
 *
 * 全体の設計と運用は docs/border-prediction.md が正本。
 */
import { handleRequest } from './api.ts'
import { runCron } from './collect.ts'
import type { Env } from './env.ts'
import { runDaily } from './daily.ts'
import { runAnalysisDispatch, runCardRefreshDispatch, runMusicRefreshDispatch, runScheduleDispatch } from './dispatch.ts'
import { runFinals } from './finals.ts'
import { runIntro } from './intro.ts'
import { runSpurt } from './spurt.ts'
import { runStart } from './start.ts'

/** 5分ごとの見回り: 終わった直後の回を歴代の表へ足す（finals.ts）と、21時の日報（daily.ts）、終了3時間前の追い込み（spurt.ts）、開始15分前の告知（start.ts）、1回のイベントに1本の機能紹介（ガチャの日か翌日の12時。intro.ts）、GitHub Actions の起動（解析ジョブを22:45・10:45、次の回が未登録のあいだ日程の取り込みを1時間に1回、カード・イベントの取り込みを0:05・12:05・15:05・20:05・21:05、楽曲データの取り込みを3:15・15:15・22:15。dispatch.ts）。wrangler.jsonc の crons と同じ文字列 */
export const FINALS_CRON = '*/5 * * * *'

export default {
  fetch(req, env) {
    return handleRequest(req, env)
  },
  async scheduled(controller, env, ctx) {
    // 5分ごとの見回りと、30分ごとの収集は別の Cron。:05 と :35 は両方が別々に呼ばれる
    if (controller.cron === FINALS_CRON) {
      const now = Date.now()
      ctx.waitUntil(
        runFinals(env, now).then(
          (r) => {
            if (r.status !== 'idle') console.log('finals', JSON.stringify(r))
          },
          (err) => console.error('finals failed', err),
        ),
      )
      ctx.waitUntil(
        runDaily(env, now).then(
          (r) => {
            if (r.status === 'queued' || r.status === 'skip') console.log('daily', JSON.stringify(r))
          },
          (err) => console.error('daily failed', err),
        ),
      )
      ctx.waitUntil(
        runSpurt(env, now).then(
          (r) => {
            if (r.status === 'queued' || r.status === 'skip') console.log('spurt', JSON.stringify(r))
          },
          (err) => console.error('spurt failed', err),
        ),
      )
      ctx.waitUntil(
        runStart(env, now).then(
          (r) => {
            if (r.status === 'queued' || r.status === 'skip') console.log('start', JSON.stringify(r))
          },
          (err) => console.error('start failed', err),
        ),
      )
      ctx.waitUntil(
        runIntro(env, now).then(
          (r) => {
            if (r.status === 'queued' || r.status === 'skip') console.log('intro', JSON.stringify(r))
          },
          (err) => console.error('intro failed', err),
        ),
      )
      ctx.waitUntil(
        runAnalysisDispatch(env, now).then(
          (r) => {
            // 起動したときと、起動できなかったときだけ残す（ふだんの見回りは残さない）
            if (r.status !== 'idle') console.log('dispatch-analysis', JSON.stringify(r))
          },
          (err) => console.error('dispatch-analysis failed', err),
        ),
      )
      ctx.waitUntil(
        runScheduleDispatch(env, now).then(
          (r) => {
            if (r.status !== 'idle') console.log('dispatch-schedule', JSON.stringify(r))
          },
          (err) => console.error('dispatch-schedule failed', err),
        ),
      )
      ctx.waitUntil(
        runCardRefreshDispatch(env, now).then(
          (r) => {
            if (r.status !== 'idle') console.log('dispatch-cards', JSON.stringify(r))
          },
          (err) => console.error('dispatch-cards failed', err),
        ),
      )
      ctx.waitUntil(
        runMusicRefreshDispatch(env, now).then(
          (r) => {
            if (r.status !== 'idle') console.log('dispatch-music', JSON.stringify(r))
          },
          (err) => console.error('dispatch-music failed', err),
        ),
      )
      return
    }
    ctx.waitUntil(
      runCron(env, Date.now()).then(
        (r) => console.log('cron', JSON.stringify(r)),
        (err) => console.error('cron failed', err),
      ),
    )
  },
} satisfies ExportedHandler<Env>
