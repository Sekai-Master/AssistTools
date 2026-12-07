/**
 * 表の定義（migrations/）の確かめ。本物のマイグレーション SQL を node:sqlite に流し、読み方が索引に乗るかを見る。
 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  const dir = path.join(import.meta.dirname, '..', 'migrations')
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'))
  return db
}

function plan(db: DatabaseSync, sql: string): string {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' / ')
}

/**
 * 有効な版を引く読み方（db.ts の activeModel・activeSpecialEvents・activeModelSummary・putModel）。
 * ★ 以前は models を全部なめていた（版は学習のたびに増え、消さない）。条件つき索引 models_active（0003）に乗ること
 */
describe('models.active の読み方', () => {
  const READS = [
    'SELECT version, body FROM models WHERE active = 1 LIMIT 1',
    "SELECT json_extract(body, '$.special.events') AS ev FROM models WHERE active = 1 LIMIT 1",
    'SELECT summary FROM models WHERE active = 1 LIMIT 1',
    'SELECT version FROM models WHERE active = 1 LIMIT 1',
    'UPDATE models SET active = 0 WHERE active = 1',
  ]

  for (const sql of READS) {
    it(`索引に乗る: ${sql}`, () => {
      const p = plan(migrated(), sql)
      expect(p).toContain('models_active')
      expect(p).not.toMatch(/^SCAN models$|SCAN models(?! USING)/)
    })
  }

  it('版を切り替えても、有効な版は 1 行で、索引から引ける', () => {
    const db = migrated()
    const put = db.prepare('INSERT INTO models (version, created_at, active, body, summary) VALUES (?, 0, ?, ?, ?)')
    for (let i = 0; i < 50; i++) put.run(`v${i}`, 0, '{}', '{}')
    put.run('cur', 1, '{}', '{"v":"cur"}')
    db.exec("UPDATE models SET active = 0 WHERE active = 1; UPDATE models SET active = 1 WHERE version = 'v7'")
    expect(db.prepare('SELECT version FROM models WHERE active = 1').all()).toEqual([{ version: 'v7' }])
    expect(db.prepare('SELECT count(*) AS n FROM models INDEXED BY models_active WHERE active = 1').get()).toEqual({ n: 1 })
  })
})
