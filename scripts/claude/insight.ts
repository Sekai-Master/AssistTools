/**
 * ③ 答え合わせの一言解説 と ④ モデルの改善案（純粋関数）。実行は scripts/border/analyze.ts の答え合わせのあと。
 *
 * ★ 一言解説（X に出る）に渡すのは答え合わせのレポートの数字だけ。それ以外の事実を書かせない。
 * ★ 改善案には、解析ジョブが計算した追加の材料（proposal-material.ts）も渡す（2026-12-07 Nori「材料は厚くしてください」）。
 *   数字はコードで計算して渡し、モデルに計算させない
 * ★ 改善案は「次に試す候補」を出させるだけで、採るかどうかは今の前向きの検証（fit.ts）が決める
 *   （Claude を審判にしない。2026-10-08 Nori と合意）。
 */
import type { ModelSummary } from '../../workers/border/src/fit.ts'
import { BORDER_PAGE_URL, formatMan, xWeight } from '../../workers/border/src/posts.ts'
import type { Report } from '../border/report.ts'
import { X_BUDGET, safeForX } from './xposts.ts'

const pct = (x: number) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`

/** レポートを、順位ごとの1行の事実に直す（Claude に渡すのはこれだけ） */
export function reportFacts(r: Report): string[] {
  return r.ranks.map((x) => {
    const at = (c: number) => x.prospective.find((p) => p.checkpoint === c)
    const parts = [0.5, 0.85]
      .map((c) => {
        const p = at(c)
        if (!p) return `経過${c * 100}%の予測 なし`
        const band = p.inBand == null ? '' : p.inBand ? '・8割の幅の中' : '・8割の幅の外'
        return `経過${c * 100}%の予測 ${formatMan(p.predicted)}（誤差 ${pct(p.error)}${band}）`
      })
      .join('、')
    return `${x.rank}位: 実測 ${formatMan(x.final)}、${parts}`
  })
}

export const INSIGHT_SYSTEM = `あなたはプロセカのイベントのボーダー予測の解説係です。終わったイベントの答え合わせの数字を渡すので、外れ方の要点を一言で書いてください。

決まり:
- 日本語で 1〜2 文、全体で 90 字以内
- 渡した数字と事実だけを使う。原因は断定しない（「〜とみられます」「〜の可能性があります」）
- どの順位が、どちら向きに、どのくらい外れたか（または当たったか）を一番に書く
- プレイヤー個人・運営への評価に触れない。URL・ハッシュタグ・絵文字は書かない
- 解説の文だけを出す（前置き・引用符を付けない）`

/**
 * 順位の数と、8割の幅に入った順位の数（幅の無い予測は数えない）。
 * 2026-10-25: 221 の一言が事実に無い「6」で弾かれた（6順位の数とみられる）。数えた数も事実として渡す
 */
function countFacts(r: Report): string {
  const inBand = (c: number) => r.ranks.filter((x) => x.prospective.find((p) => p.checkpoint === c)?.inBand === true).length
  return `全体: ${r.ranks.length}順位。8割の幅の中は、経過50%で${inBand(0.5)}順位・経過85%で${inBand(0.85)}順位`
}

export function insightUser(r: Report): string {
  return [`イベント: ${r.name}（${r.durationHours}時間）`, '', ...reportFacts(r), countFacts(r)].join('\n')
}

interface NumberToken {
  value: number
  decimals: number
  percent: boolean
}

/**
 * 文の中の数（「1,812万」の 1812、「-5.0%」の 5.0）。全角の数字も拾う。
 * ここでは符号を見ない。順位と向きの組は rankDirectionMismatch が、拾える言い回しだけ見る（監査 3.3-3）
 */
function numberTokens(text: string): NumberToken[] {
  const src = text.normalize('NFKC')
  return [...src.matchAll(/(\d[\d,]*)(?:\.(\d+))?(\s*%)?/g)].map((m) => ({
    value: Number(`${m[1].replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`),
    decimals: m[2]?.length ?? 0,
    percent: m[3] != null,
  }))
}

/**
 * 一言に出てくる数が、渡した事実（insightUser の文）にあるか（レビュー L4: 承認なしで X に出るので、数の作り話を止める）。
 * % は丸めを許す（事実の「誤差 -10.0%」を「10%」と書くのは通す）。それ以外の数は同じ値が事実にあること。
 * 差や比を自分で計算した数は通さない（外れたら積まないだけなので、厳しめに倒す）
 */
export function unknownNumber(text: string, facts: string): string | null {
  const known = numberTokens(facts)
  for (const t of numberTokens(text)) {
    const tol = t.percent ? 0.5 * 10 ** -t.decimals + 1e-9 : 0
    const ok = known.some((k) => k.percent === t.percent && Math.abs(k.value - t.value) <= tol)
    if (!ok) return `${t.value}${t.percent ? '%' : ''}`
  }
  return null
}

/** 事実の文（reportFacts の行）から、順位ごとの符号つきの誤差（%）。経過50%・85%の両方 */
function factErrors(facts: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const line of facts.normalize('NFKC').split('\n')) {
    const m = /^(\d+)位:/.exec(line)
    if (!m) continue
    const errs = [...line.matchAll(/誤差 ([+-]?\d+(?:\.\d+)?)%/g)].map((x) => Number(x[1]))
    out.set(Number(m[1]), [...(out.get(Number(m[1])) ?? []), ...errs])
  }
  return out
}

interface RankClaim {
  rank: number
  value: number
  decimals: number
  /** +1 高く・-1 低く。書かれていなければ null（大きさだけ見る） */
  sign: 1 | -1 | null
  text: string
}

const SIGN = '([+\\-−－]?)'
const NUM = '(\\d+(?:\\.\\d+)?)'
/**
 * 数の後ろの向きの言葉。予測が主語と決まる言い回しだけ（「3.5%高く外れ」「5%下に外れ」「過大」）。
 * 「上振れ・下振れ」「高く・低く」だけ・「上回る・下回る」は、実測が主語なら向きが逆になるので見ない（大きさだけ照らす）
 */
const DIRECTION = '(?:\\s*(?:ほど|程度|前後|近く)?\\s*(高く外|低く外|上に外|下に外|過大|過小))?'
/** 数の直後がこれなら誤差の主張ではない（「5%以内」「3%未満」「80%の確率」） */
const NOT_ERROR = '(?!\\s*(?:以内|未満|以上|以下|台|の確率|の幅))'
const signOf = (s: string | undefined): 1 | -1 | null => (s === '-' || s === '−' || s === '－' ? -1 : s === '+' ? 1 : null)
const signOfWord = (w: string | undefined): 1 | -1 | null => (w == null ? null : /^(高|上|過大)/.test(w) ? 1 : -1)

/**
 * 一言の中の「N位と誤差」の組。拾うのは、順位と数がすぐ隣り合う言い回しだけ（離れた文は組にしない＝これまでどおり数だけ見る）:
 *   「200位(-2.4%)」「500位が-3.5%」「1000位は5%下に外れ」「200位と2000位が3.5%高く」「最大3.0%（500位・経過85%）」
 */
function rankClaims(text: string): RankClaim[] {
  // 「2,000位」の桁区切りは落とす（000位と読まない）
  const src = text.normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1')
  const out: RankClaim[] = []
  const push = (ranks: string, sign: string | undefined, num: string, word: string | undefined, whole: string) => {
    const s = signOf(sign) ?? signOfWord(word)
    for (const r of ranks.match(/\d+(?=位)/g) ?? [])
      out.push({ rank: Number(r), value: Number(num), decimals: num.split('.')[1]?.length ?? 0, sign: s, text: whole })
  }
  // 「200位(-2.4%)」
  for (const m of src.matchAll(new RegExp(`(\\d+位)\\s*[（(]\\s*${SIGN}\\s*${NUM}\\s*%${NOT_ERROR}`, 'g'))) push(m[1], m[2], m[3], undefined, m[0])
  // 「500位が-3.5%」「1000位は5%下に外れ」「200位と2000位が3.5%高く外れ」
  for (const m of src.matchAll(new RegExp(`((?:\\d+位\\s*[と・、]\\s*)*\\d+位)\\s*[がはも]\\s*${SIGN}\\s*${NUM}\\s*%${NOT_ERROR}${DIRECTION}`, 'g')))
    push(m[1], m[2], m[3], m[4], m[0])
  // 「最大3.0%（500位・経過85%）」。前が「経過」「率」の数（経過率・的中率）は誤差でないので組にしない
  for (const m of src.matchAll(new RegExp(`((?:経過|率)\\s*)?${SIGN}${NUM}\\s*%\\s*[（(]\\s*(\\d+位)`, 'g'))) {
    if (m[1]) continue
    push(m[4], m[2], m[3], undefined, m[0])
  }
  return out
}

/**
 * 一言の「N位 …（±x%）」「N位が x% 高く／低く」の組が、事実の（順位, 符号つきの誤差）にあるか（監査 3.3-3、2026-12-07 Nori「足す」）。
 * 数だけの照合（unknownNumber）は事実のどこかに同じ数があれば通すので、順位の取り違えと向きの取り違えを素通りさせていた。
 * 大きさは unknownNumber と同じく書いた桁までの丸めを許す。向きは書かれているときだけ見る（0.0% 付近はどちら向きでもよい）。
 * 組を拾えない言い回しは見ない（今のまま通す）。合わない組があれば理由を返す
 */
export function rankDirectionMismatch(text: string, facts: string): string | null {
  const known = factErrors(facts)
  for (const c of rankClaims(text)) {
    const errs = known.get(c.rank) ?? []
    const tol = 0.5 * 10 ** -c.decimals + 1e-9
    const ok = errs.some((e) => Math.abs(Math.abs(e) - c.value) <= tol && (c.sign == null || Math.abs(e) <= tol || Math.sign(e) === c.sign))
    if (!ok) {
      const said = `${c.sign == null ? '' : c.sign > 0 ? '+' : '-'}${c.value.toFixed(c.decimals)}%`
      const fact = errs.length > 0 ? `事実は ${errs.map((e) => `${e > 0 ? '+' : ''}${e.toFixed(1)}%`).join('・')}` : '事実にその順位が無い'
      return `${c.rank}位の誤差が事実と合わない（一言は ${said}、${fact}。順位か向きの取り違え）`
    }
  }
  return null
}

/** Claude の一言が型に合っているか。合っていなければ理由を返す。facts は Claude に渡した文（insightUser） */
export function checkInsight(text: string, facts: string): string | null {
  if (text.length === 0) return '空'
  if ([...text].length > 120) return `長すぎる（${[...text].length}字）`
  if (/https?:\/\//.test(text)) return 'URL が入っている'
  if (/[#＃]/.test(text)) return 'ハッシュタグが入っている'
  if (/\n\s*\n/.test(text)) return '段落が分かれている'
  const stray = unknownNumber(text, facts)
  if (stray) return `渡していない数が入っている（${stray}）`
  const mismatch = rankDirectionMismatch(text, facts)
  if (mismatch) return mismatch
  return safeForX(text)
}

/** 一言解説の投稿。入りきらなければハッシュタグを外す。イベント名も確かめる（外から来る文字なので） */
export function insightPost(eventName: string, insight: string): string | null {
  if (safeForX(eventName) != null) return null
  const build = (tags: boolean) =>
    [`【ボーダー予測・答え合わせの補足】${eventName}`, '', insight, '', BORDER_PAGE_URL, ...(tags ? ['#プロセカボーダー'] : [])].join('\n')
  if (xWeight(build(true)) <= X_BUDGET) return build(true)
  if (xWeight(build(false)) <= X_BUDGET) return build(false)
  return null
}

/**
 * 一言解説の投稿に添えるデータ。Bot（sekaimaster-bot の src/border/thread.ts）は、これを見て
 * その回の答え合わせ（`<回>:result`）への返信にし、推移のグラフ（trendCard.ts）を1枚付ける（2026-10-26 Nori「ツリーに」）。
 * 古い Bot は知らない kind を文字だけ・単独で送るので、Bot とどちらを先に入れても壊れない
 */
export interface InsightPayload {
  kind: 'insight'
  eventId: number
  /** 返信先の投稿キューの id */
  replyTo: string
}

export const insightPayload = (eventId: number): InsightPayload => ({ kind: 'insight', eventId, replyTo: `${eventId}:result` })

/**
 * ④ 改善案の system。モデルの説明と「試して入れなかったもの」は docs/border-prediction.md・scripts/border/research/RESULTS.md・
 * brain の log/2026-09-02-border-prediction-system.md §10・§14.5・Documents\border-research\experiments（unit-share.md・holiday-term/RESULTS.md・
 * weekday-end/weekday-bias.md・chara-pickup/REPORT.md）から写した（2026-12-07）。モデルを変えたらここも直す
 */
export const PROPOSAL_SYSTEM = `あなたはプロセカのイベントのボーダー予測モデルの研究係です。終わったイベントの答え合わせと、解析ジョブが計算した材料を渡すので、外れた理由を考え、次に試す候補を出してください。採るかどうかはここでは決めません（後で人が前向き検証にかけて決めます）。

# いまのモデル（share-median-v1。2026-12 時点の本番）
予測の式: 終値予測 = いまの実測 ÷ シェア表(長さ, 順位, 経過率)。シェアは「その経過率の時点に、終値の何割まで積み上がっていたか」。水準（回の熱さ）はいまの実測が運ぶので、過去から借りるのは形だけ。経過率の格子は 2% 刻み。誤差 = 予測 ÷ 終値 − 1（マイナス＝低く外した）。学習は 124 回以降の終わったマラソン（Memories を含む。みんなでライブ停止中に開いた 226・227 は外す）。順位は 50・100・200・500・1000・2000位。
1. 王者の表: 候補 4 つ（同じ長さの全履歴の中央値／同じ長さの直近 8 回／長さを問わず直近 12 回／同じ長さの全履歴を直近 5 回の偏りで補正）を、順位ごとに前向き検証（その回の開始前に終わった回だけで作った表で当てる）で採点する。1 回の点数は経過 40〜96% の |誤差| の中央値。直近 8 回の平均で比べ、挑戦者が 5% 以上良いときだけ入れ替える。
2. 率モデルとの混ぜ合わせ（2026-10-28）: 全マラソンの「1時間あたりの伸び率」を、回ごとの切片＋経過時間の折れ線＋残り時間の折れ線＋JST の時刻（3時間ごと）で当てはめた表を作り、王者の表と幾何平均する。
3. 休みの日の項（2026-11-26）: 率モデルに「休みの日（JST の土日＋国民の祝日）の1時間の伸びは平日の exp(β) 倍」の項を足した当てはめと足さない当てはめを作り、その回の日程での表の比 r を、これから始まる回の長さの表に r^0.5 で掛ける（序盤の差し替えの部分には掛けない）。全履歴の exp(β) は 50位 1.27・100位 1.22・200位 1.17・500位 1.15・1000位 1.13・2000位 1.10。帯を作る過去の回の誤差も同じ倍率で直す。
4. 序盤の差し替え（2026-10-26）: 経過 20・30・40% のどれかより前を、全マラソンを経過時間と残り時間でそろえて混ぜた表（(1−p)×経過時間でそろえた中央値＋p×残り時間でそろえた中央値）に差し替える。差し替えるか・どこまでかは順位ごとに前向き検証（直近 20 回の経過 4〜38% の |誤差|、5% 以上良いときだけ入れ替え）で選ぶ。切り替え点で予測が段差になることがある。
5. 前例の少ない長さ（自分の長さの表は前例 3 回以上の長さだけ）: 同じ長さが 1〜2 回なら、0.3 × 同じ長さの直近の回の形 ＋ 0.7 × 借り先の表。0 回なら、最短より短い・最長より長い長さは端の長さの表を借り、その間の長さは全マラソンの表を使う。日程がわかっていれば、借りた表を率モデルの表と幾何平均する。1〜2 回の長さと、端の外の 0 回の長さは参考値として帯を 1.2 倍に広げ、確度は「目安」までにする（その間の 0 回の長さは参考値にならない）。
6. 帯（8割の幅）: 王者の直近 40 回の誤差（1 回につき経過 ±4% の平均を 1 標本）の分位点。裾の広さは順位ごと・経過率の 6 区間ごとに、前向きで実際に 8 割以上入った中でいちばん狭いものを選ぶ。表に出すのは経過 4% から、帯の幅が 80 ポイント以内のとき。
7. みんなでライブ停止中の回は別の特別モデルで出し、学習と改善案から外す。
人が方向の補正を足す枠は作らない（215 で人の下方修正が精度を下げた）。補正は「補正つき候補」が前向き検証で勝ったときだけ自動で入る。

# 改善の入れ方
案は研究用の方法として足し、本番の作りと入れ子の前向き検証（ふつうの回・同じ長さを学習から抜いた回・前例 2〜3 回の模擬）で比べる。入れる基準: (a) 序盤（経過 4〜28%）・中盤（30〜58%）・終盤（60〜96%）のどの外れ幅も 90% 区間で悪化しない (b) 当たり率が 78〜88% (c) 外れ幅か区間スコアのどれかが 90% 区間で良くなる (d) 1〜2 回の大外しだけを根拠にしない。前向き検証の時点で手に入らない情報（終値・後半の実測）は候補に使えない。

# これまでに試して入れなかったもの（記録にある理由）
- 箱か混合かでプールを分ける（2026-09-02）: 混合が 7 件しかなく、割ると標本が痩せて誤差が正味で悪化。
- 属性（限定か・フェス・コラボの重なり・混合か・長さ・バナーキャラの間隔・週末開始）と直近 8 回の水準で開始前に終値を見積もり、序盤の予測と混ぜる（2026-09-30）: 属性つきの見積もりは素朴な見積もりより悪く、混ぜると開始 6〜48 時間のどこでも悪化。
- 開始が週末か平日かで表を分ける（2026-09-30）: 開始 6 時間では全順位で悪化し、12・48 時間で一部良くなるが向きが揃わない（標本が痩せる）。
- ユニットの人気（終値の水準）を事前の見込みにして序盤に混ぜる（2026-10-26）: ユニットで終値の水準は大きく違う（1000位で MMJ は時期のふつうの 0.75 倍、25時は 1.58 倍）が、前向きでは縮まない（選ばれる重みは 0〜0.25、500・1000位は 0）。開始数時間の実測がユニットの人気をすでに含み、見込みとの差は序盤の後に生じるため。同じユニットの過去の序盤の偏りを差し引く試しは 500位で 8.0→6.9% と縮んだが 50・100位で悪化し、1 ユニット 8〜20 回では後付けになるので入れていない。
- 序盤の切り替えをなだらかにする（2026-10-28）: 旧い時代（1〜85回）で悪化。
- 4 候補の平均: 精度が王者と変わらず、上乗せも無い。帯の窓を 20 回にする: 当たり率が 80% を割る。
- 前例の無い長さの表を、率モデルや経過・残りでそろえた表で丸ごと置き換える: 時代で結果が逆になる。
- 直近 24 時間の伸びで補正（回帰）: 中盤 ±0、終盤 +0.14 ポイントの悪化。221 の 1000位の外れも直らない。
- 学習を直近 30 回・45 回に絞る: 30 回は序盤 +0.42 ポイントの悪化、45 回は終盤 −0.05 ポイントだけで、ほかは差が無い。
- 率モデルを 30 分刻みの推移で当てはめ直す: 序盤 +0.26・中盤 +0.18 ポイントの悪化。
- 前例が少ない長さで、同じ長さの直近の回をそのまま使う／重み 0.5 以上で混ぜる: 前者はどの区間も借り先より悪く、後者は序盤で悪化。終盤だけ重みを抜く案も良くならなかった。
- ワールドリンクの形を借りる: 伸びがほぼ直線で終盤の追い込みが小さく、221 の 1000位の経過 50% で −32%（150時間の借り先は −19%）。
- 休みの日の項を全強度（r^1）で、または休み×時刻で入れる（2026-11-26）: 休日に終わる回の片寄りを逆向きに行き過ぎた（−3.7 → +1 ポイント前後）。休みに年末年始・お盆も入れる定義は、結果がほぼ同じで当たり率が少し悪い。
- キャラとピックアップ（2026-12-07）: バナーキャラの前回の限定からの日数（後半寄りとの相関 ρ 0.03、70 回）・限定ガチャか、はどちらも後半寄りを説明しない。特定の 2 キャラが両方★4 ピックアップの回（冬弥と彰人、5 回）は件数が少なく判断できない。前向き（24・48 時間の予測誤差）で縮んだ特徴は無い（暦も、24 時間時点の上位層の厚み〈1000位÷2000位〉も、区間が 0 をまたぐ）。
- 同じ時期の記述: 24 時間以降と以前の休みの割合の差（24 時間〜終了 − 開始〜24 時間）は、後半寄りの物差し（24 時間時点の予測からの上がり方）と相関 ρ 0.55（新時代 70 回。旧時代でも ρ 0.41）。ただし暦を特徴にしても、前向きの 24・48 時間の予測誤差は縮まなかった。
測ったが、採否の判断の記録が無いもの: 終了の曜日で予測を補正する式（2026-11-25）は、日曜に終わる回の終盤の外れ幅を 3.93→3.63% に縮めたが、全 68 回の序盤を +0.32 ポイント悪くした。経過 60% 以降だけ補正する版（結果を見た後に足した版）は序盤を変えずに同じだけ縮めた。その後に休みの日の項が入った。

# 材料の読み方
- 「伸び方の形」の比は、同じ長さの過去の回の中央値の表だけで当てたときの誤差と同じ。「本番の表」との差は、率モデル・暦・序盤の差し替え・候補の選び方の分。
- 「最近の回」の誤差は、その時に出した予測で、版は回ごとに違う。
- 欠測は欠測として扱う。材料に無い数字を作らない。計算するときは、材料のどの数字から出したか書く。

# 書くこと（日本語の Markdown。見出しはこのまま）
## 外れ方の読み
どの順位が、いつから、どちら向きに外れたか。材料のどの数字からそう言えるかを添える。推測は推測と書く。
## 外れた理由の見立て
仮説を多くて 3 つ。それぞれ、支える数字と、反する数字（あれば）。上の「入れなかったもの」と同じ筋なら、何が違うから試し直す価値があるのかを書く。
## 次に試す候補
多くて 3 つ。それぞれ「仮説」「候補の作り方（シェア表の作り方・使う過去の回の選び方・足す特徴など。前向き検証の時点で手に入るものだけで）」「前向き検証で見る指標」「効かなかったときに分かること」。
## 試さないほうがよいこと
理由つきで。
## 材料で足りなかったもの
あれば判断が変わったはずの数字やデータ。

1 回のイベントの外れだけで結論を出さない。候補は前向き検証で採否を決める前提で書く（ここで採用を決めない）。`

const pctOrDash = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(1)}%`)

/** いまのモデルの要約（順位ごと）。改善案だけに渡す */
function summaryLines(summary: ModelSummary): string[] {
  return summary.ranks.map((x) => {
    const cov = x.coverage.map((c) => `${c.covered}/${c.total}`).join(' ')
    const until = x.earlyBlend?.switchAt
    const blend = until == null ? 'なし' : `経過 ${Math.round(until * 100)}% まで`
    // 古い要約には無い欄がある（track-record の保存物）。無ければ書かない
    const early = Array.isArray(x.medianAbsErrorEarly) ? x.medianAbsErrorEarly.map((m) => `${Math.round(m.p * 100)}%:${pctOrDash(m.value)}`).join(' ') : '-'
    const mid = Array.isArray(x.medianAbsError) ? x.medianAbsError.map((m) => `${Math.round(m.p * 100)}%:${pctOrDash(m.value)}`).join(' ') : '-'
    return `- ${x.rank}位: 王者 ${x.champion}／序盤の差し替え ${blend}／表に出すのは経過 ${Math.round(x.minProgress * 100)}% から／帯の的中 ${cov}／直近 20 回の |誤差| の中央値 ${early} ${mid}`
  })
}

/** 前向き検証での、この回の再現誤差（いまの版の作り方で、この回の開始前の回だけで当てた誤差） */
function replayLines(r: Report): string[] {
  const lines = r.ranks
    .filter((x) => Array.isArray(x.replay) && x.replay.length > 0)
    .map((x) => `- ${x.rank}位: ${(x.replay ?? []).map((p) => `経過${Math.round(p.p * 100)}% ${p.error == null ? '欠測' : `${p.error > 0 ? '+' : ''}${(p.error * 100).toFixed(1)}%`}`).join('、')}`)
  return lines.length > 0 ? ['', '## いまの版の作り方で当て直した誤差（前向き検証の再現）', ...lines] : []
}

/**
 * ④ 改善案の user。答え合わせ（一言解説と同じ reportFacts）・いまのモデルの要約・追加の材料（material。取れなかったときは null）
 */
export function proposalUser(r: Report, summary: ModelSummary, material: string | null = null): string {
  return [
    `イベント: ${r.name}（${r.durationHours}時間・予測に使った版 ${r.modelVersions.join(', ')}）`,
    '',
    '## 答え合わせ',
    ...reportFacts(r),
    ...replayLines(r),
    '',
    `## いまのモデル（${summary.version}・学習 ${summary.poolSize} 件・期間 ${summary.durations.join('/')}h）`,
    ...summaryLines(summary),
    '',
    material ?? '# 追加の材料\n取れなかった（解析ジョブのログを見る）。答え合わせとモデルの要約だけで考え、材料が足りない点は「材料で足りなかったもの」に書く。',
  ].join('\n')
}
