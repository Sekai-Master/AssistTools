import { describe, expect, it } from 'vitest'
import { xWeight } from '../../workers/border/src/posts.ts'
import type { Report } from '../border/report.ts'
import { checkInsight, insightPayload, insightPost, insightUser, rankDirectionMismatch, reportFacts } from './insight.ts'
import { sanitizeForIssue } from './diagnose.ts'
import {
  MAX_SONGS_PER_RUN,
  X_BUDGET,
  newSongs,
  safeForX,
  selectable,
  songPayload,
  songPost,
  songPostId,
} from './xposts.ts'

describe('新曲の告知', () => {
  const NOW = Date.UTC(2026, 9, 8)
  const BASE = NOW - 72 * 3_600_000
  const DAY = 86_400_000
  // 選べる曲の譜面の値（musicScoreData.json の 1 曲ぶん。形は配信データのまま）
  const chart = { master: { playLevel: 28, noteCount: 900, baseScore: 1.1, skillScoreSolo: [0.03, 0.04, 0.05, 0.03, 0.06, 0.05] } }
  const noChart = { master: { playLevel: 28, noteCount: 693, baseScore: null, skillScoreSolo: null } }
  const song = (id: string, extra: object = {}) => ({ id, title: `曲${id}`, published: true, event_rate: 114, ...extra })
  const ids = (r: { id: string }[] | null) => (r ? r.map((s) => s.id) : r)

  const before = [
    song('1'),
    // 比べる元の時点では公開前だった曲（そのあと公開された）
    song('6', { publishedAt: NOW - 3_600_000 }),
  ]
  const after = [
    ...before,
    song('2', { publishedAt: NOW - 1000 }),
    song('3', { published: false }),
    song('4', { publishedAt: NOW + DAY }),
    song('5'),
  ]
  const scores = { '1': chart, '2': chart, '3': chart, '4': chart, '6': chart }

  // ★ 公開前の曲は書かない。選べない曲も「選べます」と言わない
  // ★ 公開前から楽曲データに入っていた曲も、公開されたら知らせる（レビュー M1）
  it('比べる元の時点で公開済みかつ選べた曲との差で、公開済み・選べる曲だけ', () => {
    expect(ids(newSongs({ songs: before, scores, at: BASE }, { songs: after, scores, at: NOW }))).toEqual(['6', '2'])
  })

  // ★ 2026-12 に sekai.best の譜面の値が取れず、曲 837 が値の無いまま入った（scripts/lib/musicMetas.mjs）
  it('値の無いまま公開された曲は告知しない。後の回で値が入ったら 1 回だけ告知する（72 時間を過ぎていても）', () => {
    const day0 = { songs: [song('1')], scores: { '1': chart }, at: NOW - 5 * DAY }
    const day1 = { songs: [song('1'), song('837', { event_rate: null })], scores: { '1': chart, '837': noChart }, at: NOW - 4 * DAY }
    const day5 = { songs: [song('1'), song('837')], scores: { '1': chart, '837': chart }, at: NOW }
    const day8 = { ...day5, at: NOW + 3 * DAY }
    expect(ids(newSongs(day0, day1))).toEqual([])
    // 比べる元は 72 時間前の main（値はまだ無い）。公開から 4 日たっていても告知する
    expect(ids(newSongs(day1, day5))).toEqual(['837'])
    // 比べる元が値の入った版になれば既知の曲（二度目は出ない）
    expect(ids(newSongs(day5, day8))).toEqual([])
  })

  it('元々選べた曲は告知しない', () => {
    const snap = { songs: [song('1'), song('2')], scores: { '1': chart, '2': chart }, at: BASE }
    expect(ids(newSongs(snap, { ...snap, at: NOW }))).toEqual([])
  })

  // 全部を「新しい」とみなして流す事故を止める（レビュー H1 と同じ考え方）
  it('比べる元の musicScoreData.json が読めないときは何も出さない（null）', () => {
    for (const bad of [null, undefined, [], 'x']) {
      expect(newSongs({ songs: before, scores: bad, at: BASE }, { songs: after, scores, at: NOW })).toBeNull()
    }
  })

  // 画面が落とす条件（useRankingMusics.ts・useAnalyzerMusics.ts）と同じ
  it('選べる = event_rate が 50〜300 の数で、MASTER の baseScore が数・skillScoreSolo が 6 つの数', () => {
    expect(selectable(song('1'), { '1': chart })).toBe(true)
    expect(selectable(song('1', { event_rate: null }), { '1': chart })).toBe(false)
    expect(selectable(song('1', { event_rate: 30 }), { '1': chart })).toBe(false)
    expect(selectable(song('1'), { '1': noChart })).toBe(false)
    expect(selectable(song('1'), { '1': { master: { ...chart.master, skillScoreSolo: [0.1, 0.2] } } })).toBe(false)
    expect(selectable(song('1'), { '2': chart })).toBe(false)
    expect(selectable(song('1', { published: false }), { '1': chart })).toBe(false)
    expect(selectable(song('1'), null)).toBe(false)
  })

  // ★ 2026-12-17 の Moesekai には曲 837 の EASY の値だけがあった（797 も sekai.best のころから EASY だけ）。
  //   EASY だけで「選べます」と告知しない。MASTER が入った回に 1 回だけ告知する
  it('MASTER の値が無い曲は、ほかの難易度に値があっても選べない', () => {
    const easyOnly = {
      easy: { playLevel: 6, noteCount: 200, baseScore: 1.0, skillScoreSolo: [0.03, 0.04, 0.05, 0.03, 0.06, 0.05] },
      master: { playLevel: 28, noteCount: 900, baseScore: null, skillScoreSolo: null },
    }
    expect(selectable(song('837'), { '837': easyOnly })).toBe(false)
    expect(selectable(song('837'), { '837': { easy: easyOnly.easy } })).toBe(false)
    expect(selectable(song('837'), { '837': { easy: easyOnly.easy, master: chart.master } })).toBe(true)

    const day0 = { songs: [song('1'), song('797')], scores: { '1': chart, '797': easyOnly }, at: NOW - 5 * DAY }
    const day1 = { songs: [...day0.songs, song('837')], scores: { ...day0.scores, '837': easyOnly }, at: NOW - 4 * DAY }
    const day5 = { ...day1, scores: { ...day1.scores, '837': { ...easyOnly, master: chart.master } }, at: NOW }
    // EASY だけの間は告知しない（797 も 837 も）
    expect(ids(newSongs(day0, day1))).toEqual([])
    // MASTER が入った回に告知する
    expect(ids(newSongs(day1, day5))).toEqual(['837'])
  })

  it('1曲1本。曲名はデータのまま', () => {
    expect(songPost({ id: '2', title: 'エメラルド' })).toContain('「エメラルド」')
    expect(songPostId({ id: '2', title: 'エメラルド' })).toBe('x-song-2')
  })

  it('曲名がメンションやドメインの形なら知らせない', () => {
    expect(songPost({ id: '9', title: '@everyone' })).toBeNull()
    expect(songPost({ id: '9', title: 'evil.example.com' })).toBeNull()
  })
})

describe('告知に添える画像の指示', () => {
  const doomer = { id: '775', title: 'ドゥーマー', artistName: '東京真中', Unit: '0_VS', jacketLink: 'jacket_s_775.webp' }

  it('新曲: サイトのジャケ写と曲名・作者・ユニットを Bot に渡す', () => {
    expect(songPayload(doomer)).toEqual({
      kind: 'song',
      title: 'ドゥーマー',
      artist: '東京真中',
      unit: '0_VS',
      jacketUrl: 'https://sekaimaster.pages.dev/MusicDatas/jacket/jacket_s_775.webp',
      alt: '新しく追加した曲「ドゥーマー」のジャケットと曲名のカード。効率曲ランキングと周回プランで選べます。',
    })
  })

  it('新曲: ジャケ写のファイル名が読めなければ画像なし（文字だけで出る）', () => {
    for (const jacketLink of [undefined, 123, '', '../x.webp', 'a/b.webp', 'https://evil/x.webp', 'x.svg']) {
      expect(songPayload({ ...doomer, jacketLink }), String(jacketLink)).toBeNull()
    }
    // 作者・ユニットが読めなくてもカードは出す
    expect(songPayload({ ...doomer, artistName: 5, Unit: null })).toMatchObject({ artist: null, unit: null })
  })

})

describe('承認なしで出す文面の安全の確かめ', () => {
  it('自分のサイトのリンクは通し、メンション・山かっこ・ほかのリンクやドメインは止める', () => {
    expect(safeForX('【更新】x\nhttps://sekaimaster.pages.dev/changelog')).toBeNull()
    expect(safeForX('連絡は @someone')).toContain('メンション')
    expect(safeForX('＠everyone')).toContain('メンション')
    expect(safeForX('<@&123>')).toContain('メンション')
    expect(safeForX('見て https://evil.example/x')).toContain('URL')
    expect(safeForX('evil.com を見て')).toContain('ドメイン')
    expect(safeForX('www.example を見て')).toContain('ドメイン')
  })

})

describe('1回の本数の上限', () => {
  it('新曲の告知に上限がある（比べる元が壊れたときに全部を流さない）', () => {
    expect(MAX_SONGS_PER_RUN).toBeLessThanOrEqual(5)
  })
})

describe('Issue に書く前の無害化', () => {
  it('メンションを全角に、画像を消し、GitHub と自分のサイト以外のリンクを伏せる', () => {
    const t = sanitizeForIssue('@user 見て ![x](https://evil.example/a.png) https://evil.example/p https://github.com/o/r/issues/1')
    expect(t).not.toContain('@')
    expect(t).toContain('＠user')
    expect(t).toContain('（画像は省略）')
    expect(t).toContain('（リンク省略）')
    expect(t).toContain('https://github.com/o/r/issues/1')
  })
})

const report: Report = {
  eventId: 219,
  name: 'Side by Side, Our Ways！',
  unit: 'none',
  durationHours: 246,
  startAt: 0,
  aggregateAt: 0,
  generatedAt: '',
  modelVersions: ['v'],
  ranks: [
    {
      rank: 1000,
      final: 20_000_000,
      prospective: [
        { checkpoint: 0.5, progress: 0.5, modelVersion: 'v', predicted: 18_000_000, low: 16_000_000, high: 21_000_000, error: -0.1, inBand: true, visible: true },
        { checkpoint: 0.85, progress: 0.85, modelVersion: 'v', predicted: 19_000_000, low: 18_500_000, high: 19_800_000, error: -0.05, inBand: false, visible: true },
      ],
      replay: null,
    },
  ],
}

describe('一言解説', () => {
  it('渡す事実は順位ごとの1行（実測・経過50%と85%の予測・誤差・幅の中か外か）', () => {
    expect(reportFacts(report)).toEqual([
      '1000位: 実測 2,000万、経過50%の予測 1,800万（誤差 -10.0%・8割の幅の中）、経過85%の予測 1,900万（誤差 -5.0%・8割の幅の外）',
    ])
  })

  it('長い・URL・ハッシュタグ・段落分けは通さない', () => {
    const facts = insightUser(report)
    expect(checkInsight('1000位は5%下に外れ、終盤の伸びが過去より強かったとみられます。', facts)).toBeNull()
    expect(checkInsight('あ'.repeat(121), facts)).toContain('長すぎる')
    expect(checkInsight('見て https://x.com', facts)).toContain('URL')
    expect(checkInsight('#プロセカ', facts)).toContain('ハッシュタグ')
    expect(checkInsight('一文目。\n\n二文目。', facts)).toContain('段落')
  })

  it('数は渡した事実にあるものだけ（% は丸めを許す）', () => {
    const facts = insightUser(report)
    // 事実の数そのもの・丸めた %・全角
    expect(checkInsight('1000位は経過85%の予測が1,900万で、実測2,000万より5.0%低めでした。', facts)).toBeNull()
    expect(checkInsight('1000位は経過50%で10%下に外れました。', facts)).toBeNull()
    expect(checkInsight('１０００位は５%下でした。', facts)).toBeNull()
    // 作った数・計算した差・無い順位
    expect(checkInsight('1000位は7%下に外れました。', facts)).toContain('渡していない数')
    expect(checkInsight('1000位は100万下に外れました。', facts)).toContain('渡していない数')
    expect(checkInsight('500位は5%下でした。', facts)).toContain('渡していない数')
    expect(checkInsight('1000位は5.4%下でした。', facts)).toContain('渡していない数')
  })

  it('順位の数と幅に入った数も渡す（221 は事実に無い「6」で弾かれた。6順位の数とみられる）', () => {
    const facts = insightUser(report)
    expect(facts).toContain('全体: 1順位。8割の幅の中は、経過50%で1順位・経過85%で0順位')
    expect(checkInsight('1順位のうち、経過85%で幅に入ったのは0順位でした。', facts)).toBeNull()
    expect(checkInsight('6順位のうち4順位が幅の中でした。', facts)).toContain('渡していない数')
  })

  it('投稿は 276 以内。入りきらなければハッシュタグを外す', () => {
    const short = insightPost(report.name, '1000位は5%下に外れました。') ?? ''
    expect(short).toContain('#プロセカボーダー')
    // ハッシュタグありでは超え、外せば収まる長さ
    const long = insightPost('あ'.repeat(10), 'い'.repeat(90))
    expect(long).not.toBeNull()
    expect(long).not.toContain('#プロセカ')
    expect(xWeight(long ?? '')).toBeLessThanOrEqual(X_BUDGET)
    // 外しても収まらなければ積まない
    expect(insightPost('あ'.repeat(40), 'い'.repeat(120))).toBeNull()
  })

  it('投稿に添えるデータは、その回の答え合わせへの返信の印（Bot の client.ts の形）', () => {
    expect(insightPayload(222)).toEqual({ kind: 'insight', eventId: 222, replyTo: '222:result' })
  })
})

/**
 * 一言解説の照合に「N位と向き」の組（監査 3.3-3、2026-12-07 Nori「足す」）。
 * 数だけの照合は、事実のどこかに同じ数があれば通すので、順位の取り違え・向きの取り違えを素通りさせていた
 * （insight-check.mts の実演）。223・225 の事実は本番の答え合わせ（/v1/border/track-record）を insightUser に通したもの
 */
describe('一言解説の順位と向きの照合', () => {
  const FACTS_223 = [
    'イベント: いつかの君へ、旋律を（198時間）',
    '',
    '50位: 実測 1億2,561万、経過50%の予測 1億2,526万（誤差 -0.3%・8割の幅の中）、経過85%の予測 1億2,105万（誤差 -3.6%・8割の幅の中）',
    '100位: 実測 1億229万、経過50%の予測 1億568万（誤差 +3.3%・8割の幅の中）、経過85%の予測 1億157万（誤差 -0.7%・8割の幅の中）',
    '200位: 実測 4,746万、経過50%の予測 4,593万（誤差 -3.2%・8割の幅の中）、経過85%の予測 4,631万（誤差 -2.4%・8割の幅の中）',
    '500位: 実測 2,931万、経過50%の予測 2,914万（誤差 -0.6%・8割の幅の中）、経過85%の予測 2,930万（誤差 -0.0%・8割の幅の中）',
    '1000位: 実測 2,182万、経過50%の予測 2,181万（誤差 -0.0%・8割の幅の中）、経過85%の予測 2,128万（誤差 -2.5%・8割の幅の中）',
    '2000位: 実測 887万、経過50%の予測 898万（誤差 +1.3%・8割の幅の中）、経過85%の予測 856万（誤差 -3.5%・8割の幅の中）',
    '全体: 6順位。8割の幅の中は、経過50%で6順位・経過85%で6順位',
  ].join('\n')
  const FACTS_225 = [
    'イベント: My Searing Light（174時間）',
    '',
    '50位: 実測 7,929万、経過50%の予測 8,101万（誤差 +2.2%・8割の幅の中）、経過85%の予測 7,867万（誤差 -0.8%・8割の幅の中）',
    '100位: 実測 5,741万、経過50%の予測 5,670万（誤差 -1.2%・8割の幅の中）、経過85%の予測 5,724万（誤差 -0.3%・8割の幅の中）',
    '200位: 実測 1,971万、経過50%の予測 1,913万（誤差 -2.9%・8割の幅の中）、経過85%の予測 1,924万（誤差 -2.4%・8割の幅の中）',
    '500位: 実測 1,206万、経過50%の予測 1,205万（誤差 -0.1%・8割の幅の中）、経過85%の予測 1,170万（誤差 -3.0%・8割の幅の中）',
    '1000位: 実測 880万、経過50%の予測 881万（誤差 +0.1%・8割の幅の中）、経過85%の予測 866万（誤差 -1.7%・8割の幅の中）',
    '2000位: 実測 473万、経過50%の予測 479万（誤差 +1.1%・8割の幅の中）、経過85%の予測 481万（誤差 +1.6%・8割の幅の中）',
    '全体: 6順位。8割の幅の中は、経過50%で6順位・経過85%で6順位',
  ].join('\n')

  it('事実の文は、手元の insightUser の形と同じ（試験の事実が古くならないように）', () => {
    expect(FACTS_223.split('\n')[2]).toMatch(/^50位: 実測 .+（誤差 -0\.3%・8割の幅の中）、経過85%の予測 .+（誤差 -3\.6%・8割の幅の中）$/)
    expect(reportFacts(report)[0]).toMatch(/^1000位: 実測 .+（誤差 -10\.0%・.+（誤差 -5\.0%・/)
  })

  it('223・225 で実際に出た一言は通る', () => {
    expect(checkInsight('全順位とも予測は8割の幅の中に収まりました。経過85%では200位(-2.4%)や2000位(-3.5%)でやや下振れが見られましたが、全体として大きな外れはなかったとみられます。', FACTS_223)).toBeNull()
    expect(checkInsight('全順位で予測が8割の幅に収まり、誤差も最大3.0%（500位・経過85%）にとどまるなど、全体的に高精度な予測でした。', FACTS_225)).toBeNull()
  })

  it('向きを逆にした文（223 の 2000位は -3.5% なのに「高く」）は弾く', () => {
    expect(checkInsight('経過85%では200位と2000位が3.5%高く外れ、上振れが見られました。', FACTS_223)).toContain('位の誤差が事実と合わない')
    expect(rankDirectionMismatch('経過85%では2000位が3.5%高く外れました。', FACTS_223)).toContain('2000位')
    expect(rankDirectionMismatch('2000位(+3.5%)が上振れしました。', FACTS_223)).toContain('2000位')
  })

  it('順位を入れ替えた文は弾く（223 の -3.5% は 2000位、225 の 3.0% は 500位）', () => {
    expect(checkInsight('経過85%では500位が-3.5%と下振れしました。', FACTS_223)).toContain('500位')
    expect(checkInsight('誤差は最大3.0%（1000位・経過85%）でした。', FACTS_225)).toContain('1000位')
  })

  it('正しい組と、組を拾えない言い回しは通す（拾えない文はこれまでどおり数だけ見る）', () => {
    expect(rankDirectionMismatch('2000位が3.5%低く外れました。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('100位は3.3%上に外れ、50位は3.6%下に外れました。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('500位(-0.0%)と1000位(+0.0%)はほぼ的中でした。', FACTS_223)).toBeNull()
    // 順位と数が離れている文は組にしない
    expect(rankDirectionMismatch('200位と2000位でやや下振れ（-2.4%・-3.5%）でした。', FACTS_223)).toBeNull()
    // 「経過85%」「的中率80%」は誤差でない
    expect(rankDirectionMismatch('経過85%（200位）では外れが小さめでした。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('経過率85%（200位）では外れが小さめでした。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('的中率80%（200位）でした。', FACTS_223)).toBeNull()
    // 「5%以内」「3%未満」は誤差の主張でない（レビュー MEDIUM）
    expect(rankDirectionMismatch('50位は5%以内に収まり、1000位は3%未満の外れでした。', FACTS_223)).toBeNull()
    // 「上振れ・下振れ」は実測が主語なら向きが逆になるので、大きさだけ照らす（レビュー MEDIUM）
    expect(rankDirectionMismatch('2000位が3.5%の上振れでした。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('2000位が2.5%の上振れでした。', FACTS_223)).toContain('2000位')
    // 「2,000位」の桁区切り（000位と読まない。レビュー MEDIUM）
    expect(rankDirectionMismatch('2,000位(-3.5%)が下振れしました。', FACTS_223)).toBeNull()
    expect(rankDirectionMismatch('2,000位が3.5%高く外れました。', FACTS_223)).toContain('2000位')
  })

  it('これまでの事実の形（1順位）でも同じ', () => {
    const facts = insightUser(report)
    expect(checkInsight('1000位は5%下に外れ、終盤の伸びが過去より強かったとみられます。', facts)).toBeNull()
    expect(checkInsight('1000位は5%上に外れました。', facts)).toContain('1000位')
  })
})
