/**
 * ② 公式 X の投稿の自動作成（純粋関数）。実行は x-auto-post.ts（毎日 12:17 JST）。
 *
 * ★ 曲名はデータから埋める（型で書く。Claude は使わない）。承認なしで出す（2026-09-30 Nori）。
 * ★ 版の告知は出さない。版を上げるときは Nori の手が入るので、告知も手で予約する（2026-10-31 Nori。
 *   以前の自動の版の告知は git の履歴にある）。文面の型は docs/x-operations.md 第7節。
 */
import { xWeight } from '../../workers/border/src/posts.ts'

const SITE = 'https://sekaimaster.pages.dev'
export const RANKING_URL = `${SITE}/ranking`
/** Bot が末尾のハッシュタグの候補の窓を閉じるために空白を1つ足すことがあるので、280 から余裕を取る */
export const X_BUDGET = 276

export interface Song {
  id: string
  title: string
  published?: boolean
  publishedAt?: number
  artistName?: unknown
  /** "0_VS" など */
  Unit?: unknown
  /** "jacket_s_775.webp"（public/MusicDatas/jacket/ の中のファイル名） */
  jacketLink?: unknown
  /** 基礎点。周回プランで選べるかの判定に使う */
  event_rate?: unknown
}

/** 楽曲データの 1 つの版（transformedMusics.json・musicScoreData.json の中身と、その版の時刻） */
export interface MusicSnapshot {
  songs: readonly Song[]
  /** musicScoreData.json の中身（"001" → 難易度 → 欄）。読めなければ null */
  scores: unknown
  at: number
}

/** その時刻に公開済みの曲か（公開前の曲は書かない） */
const releasedAt = (s: Song, t: number) => s.published !== false && (s.publishedAt == null || s.publishedAt <= t)

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isRecord = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** スキル枠の数（src/pages/ranking/lib/efficiency.ts の SKILL_SLOTS と同じ） */
const SKILL_SLOTS = 6

/**
 * 告知の文面どおり「効率曲ランキングと周回プランで選べる」曲か。画面が曲を落とす条件に合わせる。
 * - 効率曲ランキング（useRankingMusics.ts）: baseScore が数で、skillScoreSolo が 6 つの数の譜面が 1 つ以上ある。
 *   告知ではそれを MASTER の譜面に限る（下の ★）
 * - 周回プラン（useAnalyzerMusics.ts）: event_rate が 50〜300 の数
 * ★ 譜面の値（music_metas.json）が取れない間に入った新曲は、どちらも欠けているので選べない
 *   （scripts/lib/musicMetas.mjs）。そのあいだは告知せず、値が入った回に告知する
 * ★ MASTER の値が揃うまで選べないとみなす。配信元は公開後の曲に EASY の値だけを先に載せることがあり
 *   （2026-12-17 時点で、sekai.best 由来の曲 797・Moesekai の曲 837）、どれか 1 つの譜面で見ると、
 *   ランキングで EASY しか選べないまま「選べます」と告知する。
 *   告知は曲ごとに 1 回きり（Worker が INSERT OR IGNORE）なので、MASTER が入った後の回に出す
 */
export function selectable(song: Song, scores: unknown): boolean {
  if (song.published === false) return false
  if (!isNum(song.event_rate) || song.event_rate < 50 || song.event_rate > 300) return false
  const byDifficulty = isRecord(scores) ? scores[song.id] : undefined
  if (!isRecord(byDifficulty)) return false
  const master = byDifficulty.master
  if (!isRecord(master) || !isNum(master.baseScore)) return false
  const solo = master.skillScoreSolo
  return Array.isArray(solo) && solo.length === SKILL_SLOTS && solo.every(isNum)
}

/**
 * 新しく選べるようになった公開曲（告知する曲）。
 * ★ 「比べる元（72 時間前の main）の時点で公開済み**かつ**選べた曲」との差で見る。
 *   - id の有無で見ると、公開前から楽曲データに入っていた曲が公開されたときに告知されない（レビュー M1）
 *   - 公開済みだけで見ると、譜面の値が無いまま入った曲が、値の入る前に「選べます」と告知され、
 *     値が入ったあとは既知の曲として告知されない（2026-12 の sekai.best の 403。曲 837）
 *   同じ曲を 2 回出すことは無い（投稿の id は曲ごとに決まり、Worker が INSERT OR IGNORE）
 * @returns 比べる元の譜面の値が読めないときは null（全部を新曲とみなさないよう、何も出さない）
 */
export function newSongs(before: MusicSnapshot, after: MusicSnapshot): Song[] | null {
  if (!isRecord(before.scores)) return null
  const known = new Set(
    before.songs.filter((s) => releasedAt(s, before.at) && selectable(s, before.scores)).map((s) => s.id),
  )
  return after.songs.filter((s) => !known.has(s.id) && releasedAt(s, after.at) && selectable(s, after.scores))
}

/** 新曲の告知（1曲1本。型だけで書く。曲名はデータのまま） */
export function songPost(song: Song): string | null {
  const t = ['【更新】新しい曲を追加しました。効率曲ランキングと周回プランで選べます。', `「${song.title}」`, '', RANKING_URL].join('\n')
  return xWeight(t) <= X_BUDGET && safeForX(t) == null ? t : null
}

/**
 * 投稿に添える画像の指示（投稿キューの payload）。描くのは Bot（sekaimaster-bot の src/border/songCard.ts・image.ts）。
 * 2026-10-10 Nori「曲もジャケ写と一緒に出せるといいね」「新機能追加の告知とかも基本画像付きで」。
 * Bot は本番のサイトの中しか読まないので、ここでも同じ形に絞る（外れたら画像なしで積む＝文字だけで出る）
 */
export type AnnouncePayload =
  | { kind: 'song'; title: string; artist: string | null; unit: string | null; jacketUrl: string; alt: string }
  | { kind: 'page'; path: string; alt: string; width: number; height: number }

const shortString = (x: unknown, max: number) => (typeof x === 'string' && x.trim() && [...x].length <= max ? x.trim() : null)

/** 新曲カードの指示。ジャケ写のファイル名が読めなければ null（文字だけで出す） */
export function songPayload(song: Song): AnnouncePayload | null {
  const file = typeof song.jacketLink === 'string' ? song.jacketLink : ''
  if (!/^[A-Za-z0-9_-]+\.(webp|png|jpg)$/.test(file) || [...song.title].length > 100) return null
  return {
    kind: 'song',
    title: song.title,
    artist: shortString(song.artistName, 100),
    unit: shortString(song.Unit, 20),
    jacketUrl: `${SITE}/MusicDatas/jacket/${file}`,
    alt: `新しく追加した曲「${song.title}」のジャケットと曲名のカード。効率曲ランキングと周回プランで選べます。`,
  }
}

/**
 * 承認なしで出す文面の安全の確かめ。問題があれば理由を返す（レビュー M3）。
 * - メンション（@ ＠）・山かっこ（Discord の <@…>）を通さない
 * - 自分のサイト以外のリンク（https:// が無くても X はドメインをリンクにする）を通さない
 */
export function safeForX(text: string): string | null {
  if (/[@＠<>]/.test(text)) return 'メンションか山かっこが入っている'
  const rest = text.replace(/https:\/\/sekaimaster\.pages\.dev[^\s]*/g, '')
  if (/https?:\/\//i.test(rest)) return '自分のサイト以外の URL が入っている'
  if (/\bwww\.|[a-z0-9-]+\.(?:com|net|org|jp|io|co|me|ly|gg|dev|app|xyz|info|link|site|page)\b/i.test(rest)) return 'ドメインらしい文字列が入っている'
  return null
}

/** 1回に出す本数の上限（比べる元が壊れていて全部を「新しい」とみなす事故を止める。レビュー H1） */
export const MAX_SONGS_PER_RUN = 3
/** 投稿の id。中身から決める（入れ直しても Worker が二重にしない） */
export const songPostId = (song: Song) => `x-song-${song.id}`
