import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import {
  MIN_TABLE_SHARE,
  indexMusicCategories,
  previousCategoriesFrom,
  resolveCategories,
  tableShare,
} from './lib/musicCategories.mjs';
import { auditUnreleased, splitByRelease } from './lib/musicRelease.mjs';
import {
  difficultyFields,
  indexVocals,
  musicFields,
  previousVocalsFrom,
  resolveVocals,
  stringifyCompactNumbers,
} from './lib/musicBingoFields.mjs';
import { levelPlusField, levelPlusFields } from './lib/musicLevelPlus.mjs';
import { newCreatorSuspects } from './lib/creatorMembers.mjs';
import { bannerFields, indexBannerCharacters, previousBannersFrom, resolveBanners } from './lib/musicBanner.mjs';
import { metaScoreFields, metasFromSnapshot, newSongsWithoutMetas, resolveMetas } from './lib/musicMetas.mjs';
import { MOESEKAI_ASSET_BASE, MOESEKAI_METAS_URL, fetchImage, fetchJsonLimited } from './lib/safeFetch.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '../public/MusicDatas');
const JACKET_DIR = path.join(DATA_DIR, 'jacket');

// 取得元URL（Sekai-World マスタDB／Moesekai）。Moesekai の取り方と出典の条件は scripts/lib/safeFetch.mjs
const MASTER_DB_BASE = 'https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/main';
const musicsUrl = `${MASTER_DB_BASE}/musics.json`;
const artistsUrl = `${MASTER_DB_BASE}/musicArtists.json`;
const metasUrl = MOESEKAI_METAS_URL;
// イベント限定開催でソロ常設プレイ不可のメドレー等を判定する。
const limitedTimeMusicsUrl = `${MASTER_DB_BASE}/limitedTimeMusics.json`;
// 譜面レベルとノーツ数（難易度別）。スコア計算のレベル係数に効く。
const musicDifficultiesUrl = `${MASTER_DB_BASE}/musicDifficulties.json`;
// 曲のカテゴリ（MV の種類）。2026-08 下旬に musics.json から切り出された（#130）。
const musicCategoriesUrl = `${MASTER_DB_BASE}/musicCategories.json`;
// コラボ・タイアップの名前（「東方Projectコラボ」「劇場版プロジェクトセカイ」など）。お題ビンゴのお題に使う。
const musicCollaborationsUrl = `${MASTER_DB_BASE}/musicCollaborations.json`;
// 歌唱 ver.（歌うキャラ・人数・エイプリルフール ver.）。お題ビンゴのお題に使う（scripts/lib/musicBingoFields.mjs）。
const musicVocalsUrl = `${MASTER_DB_BASE}/musicVocals.json`;
// バナー曲（そのキャラがバナーの回のイベント曲、ワールドリンクは外す）を引く 4 つの表。ビンゴの曲を選ぶ小窓に使う
// （scripts/lib/musicBanner.mjs）。eventStories.json が約 820KB で、ほかは 10〜20KB。
// 2026-11-10 の手元の計測で、ほかの表と並べて取ると 70〜120ms で終わり、いちばん遅い music_metas.json（当時の sekai.best で 0.6〜2.5 秒）の内側に収まる
const BANNER_TABLES = ['eventMusics', 'eventStories', 'gameCharacterUnits', 'worldBlooms'];
const jacketRemoteUrl = (id) =>
  `${MOESEKAI_ASSET_BASE}/music/jacket/jacket_s_${id}/jacket_s_${id}.webp`;

// ジャケットは UI で小さく表示するので256pxで十分（原寸は数百KB）。
const JACKET_WIDTH = 256;
const JACKET_QUALITY = 80;
const JACKET_SMALL_BYTES = 60_000; // これ以下は縮小済みとみなす
// 歌うキャラがある公開曲がこの割合を切ったら警告する（2026-11-09 は 95%）。
const MIN_SINGERS_SHARE = 0.85;

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return res.json();
}

/**
 * バナー曲の 4 つの表。取れない表は null にする（scripts/lib/musicBanner.mjs が「取れない」として扱い、
 * 直前の配信データの値を引き継ぐ）。ビンゴでしか使わないので、取れなくても更新全体は止めない。
 */
async function fetchBannerTables() {
  const tables = await Promise.all(
    BANNER_TABLES.map((name) =>
      fetchJson(`${MASTER_DB_BASE}/${name}.json`).catch((err) => {
        console.warn(`${name}.json が取れない（${err.message}）`);
        return null;
      })
    )
  );
  return Object.fromEntries(BANNER_TABLES.map((name, i) => [name, tables[i]]));
}

async function toThumbnail(input) {
  return sharp(input)
    .resize({ width: JACKET_WIDTH, withoutEnlargement: true })
    .webp({ quality: JACKET_QUALITY })
    .toBuffer();
}

(async () => {
  const [musics, artists, fetchedMetas, limitedTimeMusics, musicDifficulties, musicCategories, musicCollaborations, musicVocals, bannerTables] = await Promise.all([
    fetchJson(musicsUrl),
    fetchJson(artistsUrl),
    // ★ 譜面の値（Moesekai）は、取れなくても公式マスタの新曲・レベルの変更を止めない。取れなければ null にし、
    //   下で直前の配信データから組み立てた値を使う（scripts/lib/musicMetas.mjs）。https だけ・時間切れ・30MB まで（safeFetch.mjs）
    fetchJsonLimited(metasUrl).catch((err) => {
      console.warn(`music_metas.json が取れない（${err.message}）`);
      return null;
    }),
    fetchJson(limitedTimeMusicsUrl),
    fetchJson(musicDifficultiesUrl),
    // ★ カテゴリはビンゴでしか使わないので、取れなくても更新全体は止めない
    //   （直前の配信データのカテゴリを引き継ぐ。scripts/lib/musicCategories.mjs）。
    fetchJson(musicCategoriesUrl).catch((err) => {
      console.warn(`::warning::musicCategories.json が取れない（${err.message}）。カテゴリは直前の配信データから引き継ぐ`);
      return [];
    }),
    // ★ コラボの名前もビンゴでしか使わないので、取れなくても止めない（直前の配信データの名前を引き継ぐ）
    fetchJson(musicCollaborationsUrl).catch((err) => {
      console.warn(`::warning::musicCollaborations.json が取れない（${err.message}）。コラボの名前は直前の配信データから引き継ぐ`);
      return [];
    }),
    // ★ 歌唱 ver. もビンゴでしか使わないので、取れなくても止めない（直前の配信データの値を引き継ぐ）
    fetchJson(musicVocalsUrl).catch((err) => {
      console.warn(`::warning::musicVocals.json が取れない（${err.message}）。歌うキャラ・人数は直前の配信データから引き継ぐ`);
      return [];
    }),
    // ★ バナー曲の表もビンゴでしか使わないので、取れなくても止めない（中で表ごとに null にする）
    fetchBannerTables(),
  ]);
  const collabLabelOf = new Map(musicCollaborations.map((c) => [c.id, c.label]));

  const now = Date.now();
  // 期間限定の曲の除外（調整候補の母集合から落とす）。判定は limitedTimeMusics.json に一本化する。
  //   - collaborationModeId 無し = イベント限定開催でソロ常設に無い（メドレー 674/675/676・
  //     初音ミクの激唱 388）。これらは調整曲として選べないので、いつでも published=false を焼き込む。
  //   - collaborationModeId 有り = コラボの期間だけ遊べる曲（太鼓の達人タイアップ 707/708/709、
  //     2026-02-21〜04-21）。いま開催中の行が 1 つも無ければ外す。表は履歴なので、終わった行が残ったまま
  //     再開催されても新しい行で戻る。endAt が無い・null の行は終わりが無いものとして扱う。
  //     2026-07 に「常設」として残したのは誤りで、期間の後は遊べない（Nori 2026-11-09）。
  // categories / Unit / isFullLength / タイトル文字列は判定不可・誤爆（380 スターダストメドレー
  // は limitedTimeMusics に無く published のまま）のため使わない。musicDifficulties での
  // 独立クロスチェックは検証済みだが、フェッチを増やさないため判定はここに一本化する。
  const isRunning = (e) =>
    (typeof e.startAt !== 'number' || e.startAt <= now) && (typeof e.endAt !== 'number' || now <= e.endAt);
  const runningCollabIds = new Set(
    limitedTimeMusics.filter((e) => e && e.collaborationModeId !== undefined && isRunning(e)).map((e) => e.musicId)
  );
  const limitedExcludedIds = new Set(
    limitedTimeMusics
      .filter((e) => e && (e.collaborationModeId === undefined || !runningCollabIds.has(e.musicId)))
      .map((e) => String(e.musicId).padStart(3, '0'))
  );

  let deletedSongs = [];
  const deletedPath = path.join(DATA_DIR, 'deletedSongs.json');
  if (fs.existsSync(deletedPath)) {
    try {
      deletedSongs = JSON.parse(fs.readFileSync(deletedPath, 'utf-8'));
    } catch (err) {
      console.error('deletedSongs.json 読み込み失敗:', err);
    }
  }
  const deletedIds = new Set(deletedSongs.map((s) => String(s.id).padStart(3, '0')));

  const unitMapping = {
    1: '0_VS',
    2: '1_L/n',
    3: '2_MMJ',
    4: '3_VBS',
    5: '4_WxS',
    6: '5_25',
    7: '9_oth',
  };

  // ★ 公開日を過ぎた曲だけを扱う（scripts/lib/musicRelease.mjs）。公開前の曲は曲名もジャケットも出さない。
  //   ログにも件数だけ出す（この repo の Actions のログは誰でも読めるので、曲名を書くと漏れる）。
  const { released: releasedMusics, upcoming } = splitByRelease(musics, now);
  if (upcoming.length > 0) {
    console.log(`公開前の曲 ${upcoming.length}曲は入れない（公開日を過ぎた最初の更新で入る）`);
  }

  // 難易度別データを music_id で引けるようにまとめる。
  //
  // event_rate と music_time は難易度によらず同じ値なので曲の直下に置く（従来どおり）。
  // base_score と skill_score_* は難易度ごとに違うので、ここで難易度別に持つ。
  //
  //   base_score        : スキル無しでAPしたときのスコア率（曲×難易度で固定）
  //   skill_score_solo  : スキル発動6枠それぞれが曲全体スコアに占める重み（長さ6）
  //                       ソロ／チャレンジライブ用。6枠目はリーダーのアンコール。
  //   skill_score_multi : 同じく協力ライブ（みんなでライブ）用。6枠目が重い。
  //   fever_score       : 協力ライブのフィーバー加点ぶん。base_score に 0.5 倍で足す。
  //
  // スコアは次式で出せる（sekai-calculator の高速版と同じ）:
  //   rate  = base + Σ(各枠のスコアアップ% × skill_score[i] / 100)
  //   score = floor(rate × 総合力 × 4)
  // ライブ種別ごとに base と skill_score の組が変わる（sekai-calculator と同じ対応）:
  //   ソロ/チャレライ : base_score                     × skill_score_solo
  //   協力ライブ      : base_score + fever_score × 0.5 × skill_score_multi
  //   オート          : base_score_auto                × skill_score_auto
  const DIFFICULTIES = ['easy', 'normal', 'hard', 'expert', 'master', 'append'];
  const diffByMusic = new Map();
  // append が後から増えた前例があるので、知らない難易度が来たら気づけるようにする。
  // 黙って落とすと「生成物には無いが画面にも出ない」で誰も気づかないまま数か月経つ。
  const unknownDifficulties = new Set();
  for (const d of musicDifficulties) {
    if (!d || d.musicId == null) continue;
    if (!DIFFICULTIES.includes(d.musicDifficulty)) unknownDifficulties.add(d.musicDifficulty);
    if (!diffByMusic.has(d.musicId)) diffByMusic.set(d.musicId, {});
    diffByMusic.get(d.musicId)[d.musicDifficulty] = d;
  }
  if (unknownDifficulties.size > 0) {
    console.warn(
      `⚠ 未知の難易度 ${[...unknownDifficulties].join(', ')} を検出。` +
        'scripts/refresh-music-data.js の DIFFICULTIES と src/pages/ranking/useRankingMusics.ts の DIFFICULTY_ORDER に追加が必要です。'
    );
  }
  // 直前の配信データは、取れない表があるときの引き継ぎ用（カテゴリ・歌唱・バナー曲・譜面の値）。上書きする前にここで読む。
  let previousSnapshot = null;
  try {
    previousSnapshot = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'transformedMusics.json'), 'utf-8'));
  } catch (err) {
    console.warn('直前の transformedMusics.json を読めない（引き継ぎ無しで続ける）:', err.message);
  }
  let previousScoreData = null;
  try {
    previousScoreData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'musicScoreData.json'), 'utf-8'));
  } catch (err) {
    console.warn('直前の musicScoreData.json を読めない（譜面の値の引き継ぎ無しで続ける）:', err.message);
  }

  // 譜面の値（music_metas.json）。取れない・配列でない・急に減った日は、直前の配信データから組み立てた値を使う。
  // 直前の配信データも無ければ、今までどおり止める（scripts/lib/musicMetas.mjs）
  const releasedIds = releasedMusics.map((m) => m.id);
  const metaResult = resolveMetas(releasedIds, fetchedMetas, metasFromSnapshot(previousScoreData, previousSnapshot));
  if (!metaResult.metas) {
    console.error(`譜面の値を用意できない（${metaResult.problem}）。書き出さずに止める`);
    process.exit(1);
  }
  const metas = metaResult.metas;
  console.log(
    `譜面の値: 取得 ${metaResult.fetchedCount}曲 / 直前の配信データ ${metaResult.previousCount}曲 / ` +
      `値の変わった譜面 ${metaResult.changedCharts}/${metaResult.comparedCharts} → ` +
      (metaResult.source === 'fetched' ? '取得したものを使う' : '直前の値を引き継ぐ')
  );
  if (metaResult.droppedRows > 0) {
    console.warn(`::warning::取得した譜面の値のうち、使えない行 ${metaResult.droppedRows}行を捨てた（上流の形が変わった可能性がある）`);
  }
  if (metaResult.source === 'previous') {
    // ★ id と件数だけ（曲名は書かない。ログは誰でも読める）
    const missingMetas = newSongsWithoutMetas(releasedMusics, metas);
    console.warn(
      `::warning::譜面の値を直前の配信データから引き継いだ（${metaResult.problem}）。` +
        `譜面の値の無い新曲 ${missingMetas.length}件` +
        (missingMetas.length > 0 ? `: ${missingMetas.join(', ')}` : '') +
        '（スコア欄・曲の長さ・基礎点が無いまま載る。取れるようになった最初の更新で埋まる）'
    );
  }

  const metaByMusic = new Map();
  for (const x of metas) {
    if (!x || x.music_id == null) continue;
    if (!metaByMusic.has(x.music_id)) metaByMusic.set(x.music_id, {});
    metaByMusic.get(x.music_id)[x.difficulty] = x;
  }

  /** 1曲ぶんの難易度別データ。存在する難易度だけを持つ。 */
  function buildDifficulties(musicId) {
    const dm = diffByMusic.get(musicId) ?? {};
    const mm = metaByMusic.get(musicId) ?? {};
    const out = {};
    for (const key of DIFFICULTIES) {
      const d = dm[key];
      const meta = mm[key];
      if (!d && !meta) continue;
      out[key] = {
        playLevel: d ? d.playLevel : null,
        noteCount: d ? d.totalNoteCount : null,
        // baseScore・skillScoreSolo・baseScoreAuto・skillScoreAuto・skillScoreMulti・feverScore（中身は scripts/lib/musicMetas.mjs）
        ...metaScoreFields(meta),
        // レベルの「+」（v7.2.0 から）。+ の譜面だけ isPlus: true を最後に足す。playLevel は数のまま（scripts/lib/musicLevelPlus.mjs）
        ...levelPlusField(d),
      };
    }
    return out;
  }

  // カテゴリ（取り先の順と理由は scripts/lib/musicCategories.mjs）。
  const categoryIndex = indexMusicCategories(musicCategories);
  const previousCategories = previousCategoriesFrom(previousSnapshot);
  // コラボの名前の表が取れなかった日は、直前の配信データの名前を使う（無いまま書くとビンゴのテストで更新が止まる）
  const previousCollabOf = new Map(
    (Array.isArray(previousSnapshot) ? previousSnapshot : [])
      .filter((p) => p && typeof p.collab === 'string')
      .map((p) => [Number(p.id), p.collab])
  );
  const collabOf = (m) =>
    collabLabelOf.size > 0 ? collabLabelOf.get(m.musicCollaborationId) : previousCollabOf.get(m.id);
  // 歌唱の表が取れなかった日も、直前の配信データの値を使う（コラボの名前と同じ理由）
  const vocalIndex = indexVocals(musicVocals);
  const previousVocals = previousVocalsFrom(previousSnapshot);
  const vocalOf = new Map(releasedMusics.map((m) => [m.id, resolveVocals(m.id, vocalIndex, previousVocals)]));
  const categoryOf = new Map(
    releasedMusics.map((m) => [m.id, resolveCategories(m, categoryIndex, previousCategories)])
  );
  // バナー曲。公開済みの曲だけに書く（始まっていない回の曲は公開前なので入らない）。
  // 表が取れない・形が変わった・急に減った日は、直前の配信データの値を引き継ぐ（scripts/lib/musicBanner.mjs）
  const bannerIndex = indexBannerCharacters(bannerTables);
  const banners = resolveBanners(
    releasedMusics.map((m) => m.id),
    bannerIndex,
    previousBannersFrom(previousSnapshot)
  );

  const transformed = releasedMusics.map((m) => {
    const id = String(m.id).padStart(3, '0');
    const artist = artists.find((a) => a.id === m.creatorArtistId);
    const seqStr = String(m.seq);
    const unit = unitMapping[seqStr.length >= 2 ? seqStr[1] : ''] || '';
    const { categories } = categoryOf.get(m.id);
    const meta = metas.find((x) => x.music_id === m.id);
    // 公開前の曲はもう入ってこないので、ここで false になるのは配信停止とイベント限定だけ
    let published = m.publishedAt <= now;
    if (deletedIds.has(id)) published = false;
    // メドレー等（イベント限定・ソロ常設なし）は調整候補から除外する。
    if (limitedExcludedIds.has(id)) published = false;
    return {
      id,
      title: m.title,
      pronunciation: m.pronunciation,
      creatorArtistId: m.creatorArtistId,
      artistName: artist ? artist.name : '',
      default: m.seq,
      Unit: unit,
      categories,
      publishedAt: m.publishedAt,
      published,
      isNewlyWrittenMusic: m.isNewlyWrittenMusic,
      // コラボ・タイアップの曲だけ名前を持たせる（ほかの曲には項目自体を書かない）
      ...(collabOf(m) ? { collab: collabOf(m) } : {}),
      isFullLength: m.isFullLength,
      jacketLink: `jacket_s_${id}.webp`,
      music_time: meta ? meta.music_time : null,
      event_rate: meta ? meta.event_rate : null,
      // お題ビンゴ用（歌うキャラ・歌唱 ver.・3DMV の人数・作詞と作曲・譜面）。値が無い・偽の項目は書かない
      ...vocalOf.get(m.id).fields,
      ...musicFields(m),
      ...difficultyFields(diffByMusic.get(m.id)),
      // ビンゴの曲を選ぶ小窓の「バナー曲だけ」用。バナーの無い曲には項目自体を書かない
      ...bannerFields(m.id, banners.bannerOf),
      // レベルの「+」（v7.2.0 から）。+ の譜面がある難易度だけ masterPlus などを最後に足す（scripts/lib/musicLevelPlus.mjs）
      ...levelPlusFields(diffByMusic.get(m.id)),
    };
  });

  // 難易度別データは別ファイルにする。
  // 曲単位のデータ（transformedMusics.json）はほぼ全ツールが読むのに対し、
  // 難易度別データを使うのはランキングだけ。同梱すると 340KB → 2.5MB になり、
  // 難易度データを使わないツールにまで転送量を押し付けることになる。
  const scoreData = {};
  for (const m of releasedMusics) {
    const id = String(m.id).padStart(3, '0');
    const d = buildDifficulties(m.id);
    if (Object.keys(d).length > 0) scoreData[id] = d;
  }

  // 欠落検知: マスタの公開済みの曲が全てスナップショットに入ったか
  const masterIds = new Set(releasedMusics.map((m) => String(m.id).padStart(3, '0')));
  const snapshotIds = new Set(transformed.map((m) => m.id));
  const missing = [...masterIds].filter((id) => !snapshotIds.has(id));
  if (missing.length > 0) {
    console.error('マスタにあるがスナップショットに無い曲:', missing);
    process.exit(1);
  }

  // ★ 公開前の曲の痕跡が残っていないかの検算（カードの auditLeaks と同じ考え方）。
  //   混ざっていたら書き出さずに止める。曲名はログに出さず件数だけ（ログは誰でも読める）。
  const leaked = auditUnreleased(transformed, now);
  if (leaked.length > 0) {
    console.error(`公開前の曲が ${leaked.length}件 混ざっている。書き出さずに止める`);
    process.exit(1);
  }

  // 難易度データの欠落は警告にとどめる（配信直後は音源解析が追いつかず
  // music_metas 側に載っていないことがあり、そこで更新全体を落としたくない）。
  const noDifficulty = transformed.filter((m) => m.published && !scoreData[m.id]);
  if (noDifficulty.length > 0) {
    console.warn(
      `⚠ 難易度データが無い公開曲 ${noDifficulty.length}件:`,
      noDifficulty.map((m) => `${m.id} ${m.title}`).join(', ')
    );
  }
  const noBaseScore = transformed.filter(
    (m) => m.published && scoreData[m.id]?.master && scoreData[m.id].master.baseScore == null
  );
  if (noBaseScore.length > 0) {
    console.warn(
      `⚠ MASTERの base_score が無い公開曲 ${noBaseScore.length}件:`,
      noBaseScore.map((m) => `${m.id} ${m.title}`).join(', ')
    );
  }

  // ★ #130 の再発に気付くための警告。上流で別表の形が変わると、曲は揃っているのに
  //   カテゴリだけ引き継ぎ（または空）になり、上の曲の欠落検知を素通りする。
  const categoryResults = [...categoryOf.values()];
  const bySource = (s) => categoryResults.filter((r) => r.source === s).length;
  console.log(
    `カテゴリ: 別表 ${bySource('table')} / musics.json の欄 ${bySource('field')} / ` +
      `引き継ぎ ${bySource('previous')} / なし ${bySource('none')}`
  );
  if (tableShare(categoryResults) < MIN_TABLE_SHARE) {
    console.warn(
      `::warning::カテゴリを別表（musicCategories.json）から取れた曲が ${bySource('table')}/${categoryResults.length} 曲しかない。` +
        '上流の形が変わった可能性がある（#130）'
    );
  }
  // 別表が取れているのに1曲だけ行が消えた、も引き継ぎで黙って埋まるので、どの曲かを出しておく。
  const keptIds = [...categoryOf].filter(([, r]) => r.source === 'previous').map(([id]) => id);
  if (keptIds.length > 0) {
    const shown = keptIds.slice(0, 20).join(', ');
    console.warn(
      `⚠ 別表に行が無く、直前の配信データのカテゴリを引き継いだ曲 ${keptIds.length}件: ` +
        (keptIds.length > 20 ? `${shown} ほか` : shown)
    );
  }
  // 歌唱の項目の取り先。ゲームのキャラが歌わない曲（ゲームの外の歌い手だけ・インストのタイアップ）は
  // 2026-11-09 時点で公開曲の 5% ほどある。それより大きく増えたら、上流の形が変わった合図
  const vocalResults = [...vocalOf.values()];
  const byVocalSource = (s) => vocalResults.filter((r) => r.source === s).length;
  const published = transformed.filter((m) => m.published);
  const withSingers = published.filter((m) => m.singers).length;
  console.log(
    `歌唱: 表 ${byVocalSource('table')} / 引き継ぎ ${byVocalSource('previous')} / なし ${byVocalSource('none')}` +
      ` ・ 歌うキャラがある公開曲 ${withSingers}/${published.length}`
  );
  if (published.length > 0 && withSingers / published.length < MIN_SINGERS_SHARE) {
    console.warn(
      `::warning::歌うキャラがある公開曲が ${withSingers}/${published.length} 曲しかない。上流（musicVocals.json）の形が変わった可能性がある`
    );
  }
  // バナー曲の取り先。★ 件数と表の名前だけを出す（回の番号・キャラ・曲名は書かない。scripts/lib/musicBanner.mjs の冒頭）
  console.log(
    `バナー曲: 表 ${banners.tableCount}曲 / 直前の配信データ ${banners.previousCount}曲 → ` +
      (banners.source === 'table' ? '表を使う' : '直前の値を引き継ぐ')
  );
  if (banners.problem) {
    console.warn(
      `::warning::バナー曲を直前の配信データから引き継いだ（${banners.problem}）。上流の形が変わった可能性がある。` +
        '直すまで毎日引き継ぎ、新しい曲にはバナーが付かない（scripts/lib/musicBanner.mjs）'
    );
  }
  if (bannerIndex.duplicates > 0) {
    console.warn(`⚠ 2 回以上のイベントに出た曲が ${bannerIndex.duplicates}件ある（先の回のバナーにした）`);
  }
  const noCategory = transformed.filter((m) => m.published && m.categories.length === 0);
  if (noCategory.length > 0) {
    console.warn(
      `⚠ カテゴリが無い公開曲 ${noCategory.length}件:`,
      noCategory.map((m) => `${m.id} ${m.title}`).join(', ')
    );
  }

  // お題ビンゴの作者の表に足す候補（新しい連名・表記違い）。足し忘れても今までどおり動くので、止めずに警告だけ出す
  try {
    const creatorTable = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../src/pages/bingo/creatorMembers.json'), 'utf-8')
    );
    const suspects = newCreatorSuspects(transformed, previousSnapshot, creatorTable.map((r) => r.id));
    if (suspects.length > 0) {
      console.warn(
        `::warning::新しい作者が連名・表記違いかもしれない（src/pages/bingo/creatorMembers.json に足すか確かめる）: ` +
          suspects.map((c) => `${c.id} ${c.name}`).join(' / ')
      );
    }
  } catch (err) {
    console.warn('作者の表（creatorMembers.json）を読めない（連名の確認を飛ばして続ける）:', err.message);
  }

  // 整形して書く。歌うキャラ（数の配列）だけは 1 行に詰める（ほぼ全ツールが読むので膨らませない）
  fs.writeFileSync(path.join(DATA_DIR, 'transformedMusics.json'), stringifyCompactNumbers(transformed), 'utf-8');
  // ランキングでしか使わないので整形せずに書く（転送量を優先）。
  fs.writeFileSync(
    path.join(DATA_DIR, 'musicScoreData.json'),
    JSON.stringify(scoreData),
    'utf-8'
  );
  console.log(
    `変換完了: ${transformed.length}曲 / 難易度データ ${Object.keys(scoreData).length}曲`
  );

  // ジャケット: 既存はローカルで256px縮小、無い曲だけリモート取得
  fs.mkdirSync(JACKET_DIR, { recursive: true });
  let resized = 0;
  let downloaded = 0;
  let skipped = 0;
  const failures = [];
  for (const m of transformed) {
    const file = path.join(JACKET_DIR, `jacket_s_${m.id}.webp`);
    try {
      if (fs.existsSync(file)) {
        if (fs.statSync(file).size <= JACKET_SMALL_BYTES) {
          skipped += 1;
          continue;
        }
        fs.writeFileSync(file, await toThumbnail(fs.readFileSync(file)));
        resized += 1;
      } else {
        // https だけ・10MB まで・PNG か WebP の中身だけを sharp に渡す（scripts/lib/safeFetch.mjs）。取れなければ catch で数える
        fs.writeFileSync(file, await toThumbnail(await fetchImage(jacketRemoteUrl(m.id))));
        downloaded += 1;
      }
    } catch (err) {
      failures.push(`${m.id} (${err.message})`);
    }
  }
  console.log(
    `ジャケット: 縮小 ${resized} / DL ${downloaded} / 既縮小 ${skipped} / 失敗 ${failures.length}`
  );
  if (failures.length) console.warn('取得失敗（未配信曲などは想定内）:', failures.join(', '));
})();
