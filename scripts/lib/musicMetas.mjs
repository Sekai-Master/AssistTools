/**
 * 譜面ごとのスコアの値（sekai.best の music_metas.json）。スコア計算の元（base_score・skill_score_*）と、
 * 曲の長さ・基礎点（music_time・event_rate）を持つ。公式マスタには無い値なので、ここだけ sekai.best から取る。
 *
 * ★ 取れない・配列でない・直前の配信データより明らかに少ない日は、コミット済みの配信データ
 *   （musicScoreData.json と transformedMusics.json）から同じ形の配列を組み立てて、後ろの処理をそのまま通す
 *   （2026-12-13 の午後から storage.sekai.best が自動の取得に 403 を返し、公式マスタの新曲やレベルの変更まで止まった）。
 *   空の配列で通すと、既存の全譜面のスコア欄が null で上書きされて main に入る（workflow は直接コミットする）。
 * ★ 引き継いでいる間、その日に公開された新曲はスコア欄・曲の長さ・基礎点が無いまま載る。読む側は、
 *   効率曲ランキングが baseScore の無い譜面を、周回プランなどが event_rate の無い曲を落とす（お題ビンゴには出る）。
 * ★ 取得元への拒否を回り込まない（User-Agent を変える・別の写しから取る、などはしない）。素の取得で取れなければ引き継ぐ。
 * ★ ログには件数と id だけを出す（Actions のログは誰でも読める。曲名は書かない）。
 */

/** 譜面のある曲が、直前の配信データからこの割合以上減ったら使わない（バナー曲の MAX_BANNER_DROP と同じ値）。 */
export const MAX_METAS_DROP = 0.1;

// スコア率は倍精度のまま書くと1値18文字になり、ブラウザに配る JSON が倍近く膨らむ。
// score = floor(rate × 総合力 × 4) なので、1e-6 の丸め誤差は総合力30万でも 1.2 点。
// 数百万点のスコアに対して無視できるので6桁で切る。
// ★ 6 桁に丸めた値をもう一度丸めても同じ値になる。引き継ぎで組み立てた値がここを通っても変わらない
const RATE_DIGITS = 6;
const round = (v) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(RATE_DIGITS)) : null);
const roundAll = (a) => (Array.isArray(a) ? a.map(round) : null);

/**
 * musicScoreData.json の欄 → music_metas.json の欄。並びは書き出す順（musicScoreData.json の欄の順）。
 *   base_score        : スキル無しでAPしたときのスコア率（曲×難易度で固定）
 *   skill_score_solo  : スキル発動6枠それぞれが曲全体スコアに占める重み（長さ6）
 *                       ソロ／チャレンジライブ用。6枠目はリーダーのアンコール。
 *   base_score_auto・skill_score_auto : オートは判定が全て auto(0.7) になるため専用の値が要る。
 *                       ソロ値から比で近似すると順位が狂うので実データを持つ。
 *   skill_score_multi : 協力ライブ（みんなでライブ）用。6枠目が重い。ソロと 1〜5枠から違う曲が7割あるので別に持つ。
 *   fever_score       : 協力ライブのフィーバー加点ぶん。base_score に 0.5 倍で足す。
 */
const SCORE_FIELDS = [
  ["baseScore", "base_score", round],
  ["skillScoreSolo", "skill_score_solo", roundAll],
  ["baseScoreAuto", "base_score_auto", round],
  ["skillScoreAuto", "skill_score_auto", roundAll],
  ["skillScoreMulti", "skill_score_multi", roundAll],
  ["feverScore", "fever_score", round],
];

/** musicScoreData.json の難易度ごとの欄のうち、metas から取る分。metas の行が無い譜面は全部 null。 */
export function metaScoreFields(meta) {
  return Object.fromEntries(SCORE_FIELDS.map(([field, key, conv]) => [field, meta ? conv(meta[key]) : null]));
}

const isMusicId = (v) => Number.isInteger(v) && v > 0;
const isRecord = (v) => v != null && typeof v === "object" && !Array.isArray(v);

/** 使える行: 曲の id が正の整数で、難易度が文字列。 */
const isMetaRow = (r) => isRecord(r) && isMusicId(r.music_id) && typeof r.difficulty === "string";

/**
 * コミット済みの配信データから、music_metas.json と同じ形の配列を組み立てる。
 * - 難易度の行は、metas から取った欄が 1 つでも null でない譜面だけ作る（全部 null の譜面は、元から metas の行が
 *   無かった。行を作ると、マスタからその難易度が消えた日に playLevel が null の譜面が残る）
 * - music_time・event_rate は曲ごとの値なので、その曲の全部の行に同じ値を持たせる（読む側は曲の最初の行から取る）。
 *   難易度の行が 1 つも無いのに曲の値がある曲は、難易度が null の行を 1 つ作って曲の値だけを運ぶ
 * - 公開前の曲は配信データに入っていないので、ここにも入らない
 * @param {unknown} scoreData musicScoreData.json の中身（"001" → 難易度 → 欄）
 * @param {unknown} snapshot transformedMusics.json の中身（曲の配列）
 * @returns {object[] | null} どちらかが読めない形なら null（引き継げない）
 */
export function metasFromSnapshot(scoreData, snapshot) {
  if (!isRecord(scoreData) || !Array.isArray(snapshot)) return null;
  const songOf = new Map();
  for (const m of snapshot) {
    const id = Number(m?.id);
    if (!isMusicId(id) || songOf.has(id)) continue;
    // 値はそのまま運ぶ（欄が無い曲は欄が無いまま書き戻るように、undefined も null にしない）
    songOf.set(id, { music_time: m.music_time, event_rate: m.event_rate });
  }
  const ids = new Set(songOf.keys());
  for (const key of Object.keys(scoreData)) {
    const id = Number(key);
    if (isMusicId(id)) ids.add(id);
  }

  const rows = [];
  for (const id of [...ids].sort((a, b) => a - b)) {
    const song = songOf.get(id) ?? { music_time: null, event_rate: null };
    const byDifficulty = scoreData[String(id).padStart(3, "0")];
    let made = 0;
    for (const [difficulty, d] of Object.entries(isRecord(byDifficulty) ? byDifficulty : {})) {
      if (!isRecord(d) || SCORE_FIELDS.every(([field]) => d[field] == null)) continue;
      const fields = Object.fromEntries(SCORE_FIELDS.map(([field, key]) => [key, d[field] ?? null]));
      rows.push({ music_id: id, difficulty, ...song, ...fields });
      made += 1;
    }
    if (made === 0 && (song.music_time != null || song.event_rate != null)) {
      rows.push({ music_id: id, difficulty: null, ...song });
    }
  }
  return rows;
}

/** 渡した曲（数の id）のうち、metas に使える行がある曲の数。 */
function countSongs(rows, ids) {
  const want = new Set(ids);
  return new Set(rows.filter((r) => isMetaRow(r) && want.has(r.music_id)).map((r) => r.music_id)).size;
}

/**
 * 使う metas と、どこから取ったか。
 * 取れた配列を使う。取れない（null）・配列でない・公開済みの曲のうち行のある曲が直前より MAX_METAS_DROP 以上
 * 減った日は、直前の配信データから組み立てた配列（previous）を使う。直前の配信データが無い（譜面の値のある曲が 0）なら metas は null
 * （呼ぶ側が止める。今までどおり失敗させる）。
 * ★ 数えるのは公開済みの曲だけ（ids）。取れた側に公開前の曲が入っていても数に混ぜない
 * @param {number[]} ids 公開済みの曲の id
 * @param {unknown} fetched 取れた music_metas.json の中身。取れなかったら null
 * @param {object[] | null} previous metasFromSnapshot の結果
 * @returns {{ metas: object[] | null, source: "fetched" | "previous" | null, problem: string | null, fetchedCount: number, previousCount: number }}
 */
export function resolveMetas(ids, fetched, previous) {
  const counts = {
    fetchedCount: Array.isArray(fetched) ? countSongs(fetched, ids) : 0,
    previousCount: Array.isArray(previous) ? countSongs(previous, ids) : 0,
  };
  let problem = null;
  if (fetched == null) problem = "music_metas.json が取れない";
  else if (!Array.isArray(fetched)) problem = "music_metas.json が配列でない";
  else if (counts.previousCount > 0 && counts.fetchedCount <= counts.previousCount * (1 - MAX_METAS_DROP)) {
    problem = `譜面の値のある曲が直前の ${counts.previousCount}曲から ${counts.fetchedCount}曲に減った`;
  }
  if (!problem) return { metas: fetched, source: "fetched", problem: null, ...counts };
  // ★ 行の数ではなく、公開済みの曲のうち譜面の値のある曲の数で見る。musicScoreData.json だけが空のときも、
  //   曲の値だけの行（難易度が null）は作られるので、行の数で見ると全譜面のスコア欄を null で書いてしまう
  if (counts.previousCount > 0) return { metas: previous, source: "previous", problem, ...counts };
  return { metas: null, source: null, problem: `${problem}。直前の配信データからも組み立てられない`, ...counts };
}

/**
 * metas の行が 1 つも無い新曲の id（昇順）。新曲 = metas のある曲のうちいちばん新しい曲より後に公開された曲。
 * ★ 元から metas の無い古い曲（241・290）は数えない。混ぜると新曲の件数が嘘になる
 * ★ 「直前の配信データに無い曲」で数えると、引き継いだ 2 日目からは前の日に入った新曲が数から消える。
 *   公開の時刻で見れば、取れない間に公開された曲を毎回出せる
 * @param {{ id: number, publishedAt: number }[]} musics 公開済みの曲（マスタの行）
 * @param {object[]} metas 使う metas
 */
export function newSongsWithoutMetas(musics, metas) {
  const withMeta = new Set((Array.isArray(metas) ? metas : []).filter(isRecord).map((r) => r.music_id));
  const published = (m) => (typeof m?.publishedAt === "number" ? m.publishedAt : -Infinity);
  const latest = Math.max(-Infinity, ...musics.filter((m) => withMeta.has(m?.id)).map(published));
  return musics
    // 同じ時刻に公開された曲（同時に 2 曲など）の片方だけ metas がある日も、もう片方を落とさないよう >= で比べる
    .filter((m) => m && !withMeta.has(m.id) && published(m) >= latest)
    .map((m) => m.id)
    .sort((a, b) => a - b);
}
