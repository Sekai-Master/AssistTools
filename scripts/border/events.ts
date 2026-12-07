/**
 * イベントの一覧の読み取り（純粋関数）。解析ジョブ（analyze.ts）と改善案の作り直し（scripts/claude/proposal-rerun.ts）が使う。
 * analyze.ts は import しただけで解析ジョブ全体が走るので、ほかから使う関数はこちらに置く
 */
import type { EventMeta } from '../../workers/border/src/model.ts'

/** マスタ（sekai-master-db-diff）の events.json。サイトの bonuses.json より早く新しいイベントが載る */
export const MASTER_EVENTS = 'https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/main/events.json'

/** events.json（eventType）と bonuses.json（type）のどちらの形でも読む */
export function parseEvents(list: unknown): EventMeta[] {
  if (!Array.isArray(list)) return []
  const out: EventMeta[] = []
  for (const e of list as Record<string, unknown>[]) {
    if (!e || typeof e.id !== 'number' || typeof e.startAt !== 'number' || typeof e.aggregateAt !== 'number') continue
    const type = typeof e.eventType === 'string' ? e.eventType : typeof e.type === 'string' ? e.type : 'unknown'
    // 素材名はマスタでは assetbundleName、bonuses.json では asset
    const asset = typeof e.assetbundleName === 'string' ? e.assetbundleName : typeof e.asset === 'string' ? e.asset : null
    out.push({
      id: e.id,
      name: typeof e.name === 'string' ? e.name : `event ${e.id}`,
      eventType: type,
      unit: typeof e.unit === 'string' ? e.unit : 'none',
      startAt: e.startAt,
      aggregateAt: e.aggregateAt,
      asset: asset != null && /^[a-z0-9_]+$/.test(asset) ? asset : null,
    })
  }
  return out
}
