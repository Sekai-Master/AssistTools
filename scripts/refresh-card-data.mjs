/**
 * カード・イベントの派生データを作る。既存の refresh-music-data.js と同じ流儀
 *（マスタDBから取得 → 加工 → public/ に置く）。
 *
 * ★ 公式が公開していない情報は出力に一切残さない。判断は deriveCardData.mjs 側で、
 *   ここは取得と書き出しだけを担う。最後に検算して、引っかかったら**書き出さずに落とす**
 *  （壊れた出力を置くより、古い出力のままにする方が安全）。
 *
 * 使い方: node scripts/refresh-card-data.mjs
 * 出力:   public/CardDatas/*.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import sharp from "sharp";
import { pickEventItemReduction } from "./lib/badgeConfig.mjs";
import { settleGeneratedAt } from "./lib/cardDataOutput.mjs";
import { auditLeaks, derive, publishedIds } from "./lib/deriveCardData.mjs";
import { MOESEKAI_ASSET_BASE, fetchImage } from "./lib/safeFetch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "../public/CardDatas");
const BASE = "https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/main";

/**
 * イベントバッジの除数（configs.json の event_item_reduction）を写す先。
 * アナライザーがビルド時に読む（vite.config.ts の define → eventBadges.ts）。
 *
 * ★ 生成時刻を入れない。値が変わった回だけ差分が出るようにする。
 */
const BADGE_CONFIG_FILE = path.join(OUT_DIR, "badgeConfig.json");

/**
 * カードのサムネイル。**ジャケット画像（refresh-music-data.js）と同じ方針**で、
 * 取得元を毎回叩かせるのではなく落として縮めて自前で配信する。
 * 取得元は有志の配信 Moesekai（2026-12-17 まで sekai.best。取り方と出典の条件は scripts/lib/safeFetch.mjs）。
 * パスは sekai.best と同じ。
 *
 * ★★ 取りに行く対象は「派生データに残ったカード」だけ。★★
 *   未公開カードは derive() の時点で落ちているので、ここを起点にする限り
 *   未公開アセットへのリクエスト自体が発生しない（＝取得ログにも痕跡が出ない）。
 *   **カードの一覧を src.cards（生のマスタ）から作り直してはいけない。**
 *
 * ★ 特訓後の絵があるのは trained（特訓の加算）を持つカードだけ。
 *   1★・2★・birthday には無い（実際に404が返る）ことを確認済み。
 */
const THUMB_DIR = path.join(OUT_DIR, "thumb");
const THUMB_BASE = `${MOESEKAI_ASSET_BASE}/thumbnail/chara`;
// 元画像が 128px なので、拡大はせずそのまま webp にするだけ（1枚 3〜4KB）。
const THUMB_WIDTH = 128;
const THUMB_QUALITY = 80;
const THUMB_CONCURRENCY = 8;

/**
 * 紹介カードに使う立ち絵とイベントロゴ。
 *
 * ★★ **実行時に取りに行かない。** ★★
 *   ビルド時に落として自前配信する（サムネイル・ジャケットと同じ経路。ページを開いたときの外への通信を増やさない）。
 *   以前の取得元 sekai.best は Referer 付きの要求を 403 で弾いていた（他サイトからの直リンクを塞いでいた）。
 *
 * ★ 立ち絵は★4と birthday だけ（Nori 判断 2026-08-02・約12MB）。
 *   紹介カードで使うのはリーダーの1枚で、そこに置くのは実質★4系だけなので、
 *   全レアリティを持つ（約28MB）に見合わない。★3以下がリーダーのときは
 *   画面側がサムネイルの簡易版に落ちる。
 */
const ART_DIR = path.join(OUT_DIR, "art");
const ART_BASE = `${MOESEKAI_ASSET_BASE}/character/member`;
const ART_WIDTH = 420;
const ART_QUALITY = 72;
/** 立ち絵を持つレアリティ。 */
const ART_RARITIES = new Set(["4", "birthday"]);

const LOGO_DIR = path.join(OUT_DIR, "logo");
const LOGO_BASE = `${MOESEKAI_ASSET_BASE}/event`;
const LOGO_WIDTH = 280;
const LOGO_QUALITY = 78;
/**
 * ロゴは縮める前に透明な余白を切る。Moesekai のロゴは 600×300 の枠に余白つきで入っていて（左右の余白は最大 34px ほど）、
 * そのまま縮めると全部 280×140 になり、絵が今までより小さくなる。今の保存画像（sekai.best 由来）は絵の周りを詰めた形で
 * 280×80〜177。2026-12-17 の抜き取り 18 件で、切ると高さの差が 0〜6px（4 件は一致）、切らないと最大 60px ずれた。
 */
const LOGO_TRIM = true;

/** 取ってくるマスタ。ここに足すときは、その表が日付欄を持つかを必ず確かめること。 */
const SOURCES = {
  cards: "cards.json",
  skills: "skills.json",
  cardEpisodes: "cardEpisodes.json",
  cardMysekaiCanvasBonuses: "cardMysekaiCanvasBonuses.json",
  events: "events.json",
  eventCards: "eventCards.json",
  eventDeckBonuses: "eventDeckBonuses.json",
  eventCardBonusLimits: "eventCardBonusLimits.json",
  // ★ ワールドリンク第3弾（イベント202以降）の「発揮可能総合力」の上限。
  //   日付欄を持たないが、中身は eventId と数値だけで未公開の名前を含まないので出してよい。
  eventTotalPowerLimits: "eventTotalPowerLimits.json",
  eventRarityBonusRates: "eventRarityBonusRates.json",
  // ★ ワールドリンクの「属性の種類数」ボーナス。eventId を持たない全体設定で、
  //   3種類=75% / 4種類=100% / 5種類=125%。日付欄は無いが数値だけなので出してよい。
  worldBloomDifferentAttributeBonuses: "worldBloomDifferentAttributeBonuses.json",
  masterLessons: "masterLessons.json",
  characterRanks: "characterRanks.json",
  areaItemLevels: "areaItemLevels.json",
  gameCharacterUnits: "gameCharacterUnits.json",
  mysekaiGates: "mysekaiGates.json",
  mysekaiGateLevels: "mysekaiGateLevels.json",
};

async function fetchJson(file) {
  const res = await fetch(`${BASE}/${file}`);
  if (!res.ok) throw new Error(`${file}: ${res.status} ${res.statusText}`);
  return res.json();
}

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

/**
 * 画像を1枚落として webp に縮める。取得できなければ例外（呼び出し側が数える）。
 * https だけ・10MB まで・PNG か WebP の中身だけを sharp に渡す（scripts/lib/safeFetch.mjs）。
 * trim: 縮める前に周りの透明な余白を切る（ロゴ。上の LOGO_TRIM）。
 */
async function fetchResized(url, width, quality, { trim = false } = {}) {
  const image = sharp(await fetchImage(url));
  return (trim ? image.trim() : image).resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
}

/** 落とす対象を並列で処理する共通ループ。既にあるファイルは触らない。 */
async function syncImages(label, dir, items) {
  fs.mkdirSync(dir, { recursive: true });
  const todo = items.filter((i) => !fs.existsSync(path.join(dir, `${i.name}.webp`)));
  if (todo.length === 0) {
    console.log(`${label}: ${items.length}件すべて取得済み`);
    return;
  }
  let next = 0;
  const failures = [];
  const worker = async () => {
    for (;;) {
      const item = todo[next++];
      if (!item) return;
      try {
        const buf = await fetchResized(item.url, item.width, item.quality, { trim: item.trim });
        fs.writeFileSync(path.join(dir, `${item.name}.webp`), buf);
      } catch (err) {
        failures.push(`${item.name} (${err.message})`);
      }
    }
  };
  await Promise.all(Array.from({ length: THUMB_CONCURRENCY }, worker));
  console.log(
    `${label}: 新規 ${todo.length - failures.length}件 / 既存 ${items.length - todo.length}件 / 失敗 ${failures.length}`
  );
  if (failures.length) console.warn(`  取得できなかったもの:`, failures.slice(0, 20).join(", "));
}

/** リーダーに置く立ち絵（★4・birthday のみ）。 */
function artItems(cards) {
  const items = [];
  for (const c of cards) {
    if (!ART_RARITIES.has(c.rarity)) continue;
    items.push({
      name: `${c.asset}_normal`,
      url: `${ART_BASE}/${c.asset}/card_normal.webp`,
      width: ART_WIDTH,
      quality: ART_QUALITY,
    });
    if ((c.trained?.[0] ?? 0) > 0) {
      items.push({
        name: `${c.asset}_after_training`,
        url: `${ART_BASE}/${c.asset}/card_after_training.webp`,
        width: ART_WIDTH,
        quality: ART_QUALITY,
      });
    }
  }
  return items;
}

/** イベントのロゴ。**公開済みイベントのぶんだけ**（未公開のロゴは名前だけで内容が漏れる）。 */
function logoItems(events) {
  return events
    .filter((e) => e.asset)
    .map((e) => ({
      name: e.asset,
      url: `${LOGO_BASE}/${e.asset}/logo/logo.webp`,
      width: LOGO_WIDTH,
      quality: LOGO_QUALITY,
      trim: LOGO_TRIM,
    }));
}

/**
 * カードのサムネイルを揃える。既にあるファイルは触らない（毎回2000枚落とさない）。
 * 取得できないものは警告に留める（配信の遅れ・アセット名の例外は想定内で、
 * 画像が無くても計算は動く。画面側は代替表示に落とす）。
 */
async function syncThumbnails(cards) {
  fs.mkdirSync(THUMB_DIR, { recursive: true });

  const wanted = [];
  for (const c of cards) {
    wanted.push({ asset: c.asset, variant: "normal" });
    // 特訓後の絵を持つのは特訓の加算があるカードだけ（1★・2★・birthday には無い）。
    if ((c.trained?.[0] ?? 0) > 0) wanted.push({ asset: c.asset, variant: "after_training" });
  }
  const todo = wanted.filter(
    (w) => !fs.existsSync(path.join(THUMB_DIR, `${w.asset}_${w.variant}.webp`))
  );
  if (todo.length === 0) {
    console.log(`サムネイル: ${wanted.length}枚すべて取得済み`);
    return;
  }

  let done = 0;
  const failures = [];
  const worker = async () => {
    for (;;) {
      const item = todo[done++];
      if (!item) return;
      const name = `${item.asset}_${item.variant}`;
      try {
        const webp = await fetchResized(`${THUMB_BASE}/${name}.png`, THUMB_WIDTH, THUMB_QUALITY);
        fs.writeFileSync(path.join(THUMB_DIR, `${name}.webp`), webp);
      } catch (err) {
        failures.push(`${name} (${err.message})`);
      }
    }
  };
  await Promise.all(Array.from({ length: THUMB_CONCURRENCY }, worker));

  const got = todo.length - failures.length;
  console.log(`サムネイル: 新規 ${got}枚 / 既存 ${wanted.length - todo.length}枚 / 失敗 ${failures.length}`);
  if (failures.length) console.warn("  取得できなかったもの:", failures.join(", "));
}

/** 前回書いた除数。無い・読めなければ null。 */
function previousReduction() {
  try {
    return JSON.parse(fs.readFileSync(BADGE_CONFIG_FILE, "utf8"))?.eventItemReduction ?? null;
  } catch {
    return null;
  }
}

/**
 * イベントバッジの除数を写す。
 *
 * ★ 取れない・壊れた値（1以上の整数でない）の回は**書き換えずに警告だけ出す**（最後に取れた値が残る）。
 *   カード・イベントの更新は止めない（除数はアナライザーの補助表示で、こちらの都合で巻き込まない）。
 */
async function refreshBadgeConfig() {
  let reduction = null;
  try {
    reduction = pickEventItemReduction(await fetchJson("configs.json"));
  } catch (err) {
    console.warn(`::warning::configs.json を取れなかった（${err.message}）`);
  }
  const before = previousReduction();
  if (reduction === null) {
    console.warn(
      `::warning::event_item_reduction を取れなかったので badgeConfig.json を書き換えない（前回の値 ${before ?? "なし"} のまま）`
    );
    return;
  }
  fs.writeFileSync(BADGE_CONFIG_FILE, `${JSON.stringify({ eventItemReduction: reduction })}\n`);
  console.log(
    before === reduction
      ? `イベントバッジの除数: ${reduction}（変化なし）`
      : `イベントバッジの除数: ${before ?? "なし"} → ${reduction}`
  );
}

async function main() {
  // ★ 取得中に日付をまたいでも判定が揺れないよう、時刻は最初に1回だけ固定する。
  const now = Date.now();
  console.log(`ビルド時刻: ${new Date(now).toISOString()}`);

  const src = {};
  for (const [key, file] of Object.entries(SOURCES)) {
    src[key] = await fetchJson(file);
    process.stdout.write(`  ${file} ${src[key].length}件\n`);
  }

  const out = derive(src, now);

  const dropped = {
    cards: src.cards.length - out.cards.length,
    events: src.events.length - out.events.length,
  };
  console.log(`未公開として落としたもの: カード ${dropped.cards}枚 / イベント ${dropped.events}件`);

  // 最終検算。ここで引っかかったら書き出さない。
  // ★ 出してよい id は生のマスタから規則で作る（出力から作ると、出力に紛れ込んだものを素通しする）。
  const problems = auditLeaks(out, publishedIds(src, now), now);
  if (problems.length) {
    console.error("未公開データの痕跡が残っています。書き出しを中止します:");
    for (const p of problems) console.error("  - " + p);
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  // カタログ（大きい）とボーナス表（小さく、更新が速い）を分ける。
  const files = {
    // スキルはカードが skillId（特訓後は stSkillId）で引くので、カタログと同じファイルに置く（22行しかない）。
    "cards.json": { cards: out.cards, skills: out.skills, generatedAt: out.generatedAt },
    "bonuses.json": {
      generatedAt: out.generatedAt,
      events: out.events,
      deckBonuses: out.deckBonuses,
      unitCharacters: out.unitCharacters,
      cardBonuses: out.cardBonuses,
      rarityBonuses: out.rarityBonuses,
      bonusLimits: out.bonusLimits,
      attributeBonuses: out.attributeBonuses,
    },
    /**
     * 総合力の上限だけを抜いた極小ファイル。**5行しかない。**
     *
     * ★ なぜ bonuses.json と別に出すか: 上限は効率曲ランキングでも要るが、
     *   ランキングに bonuses.json（270KB）を読ませるのは
     *   「各ツールが編成ビルダーのデータを直接読むとどのページも重くなる」という
     *   既存方針（src/lib/profiles.ts）に反する。上限の判定に要るのは
     *   開催期間と数値だけなので、それだけを切り出して配る。
     */
    "powerLimits.json": {
      generatedAt: out.generatedAt,
      events: out.events
        .filter((e) => e.powerLimit != null)
        .map((e) => ({
          id: e.id,
          name: e.name,
          startAt: e.startAt,
          aggregateAt: e.aggregateAt,
          powerLimit: e.powerLimit,
        })),
    },
    "power.json": {
      generatedAt: out.generatedAt,
      masterBonuses: out.masterBonuses,
      episodes: out.episodes,
      canvasBonuses: out.canvasBonuses,
      characterRanks: out.characterRanks,
      areaItems: out.areaItems,
      gates: out.gates,
    },
  };
  // ★ 中身が前回と同じなら generatedAt も前回のまま（ファイルを書き換えない）。差分が出なければ
  //   ワークフローはコミットせず、Pages のデプロイも走らない（lib/cardDataOutput.mjs）。
  const previous = Object.fromEntries(
    Object.keys(files).map((name) => {
      try {
        return [name, fs.readFileSync(path.join(OUT_DIR, name), "utf8")];
      } catch {
        return [name, null];
      }
    })
  );
  const { texts, changed } = settleGeneratedAt(files, previous);
  if (changed) {
    for (const [name, json] of Object.entries(texts)) {
      fs.writeFileSync(path.join(OUT_DIR, name), json);
      console.log(
        `  ${name.padEnd(14)} ${kb(json.length).padStart(8)}  (brotli ${kb(zlib.brotliCompressSync(json).length)})`
      );
    }
  } else {
    console.log("  中身は前回と同じ。generatedAt も前回のまま（JSON は書き換えない）");
  }
  await refreshBadgeConfig();
  // ★ 画像は JSON を書き出したあと（＝未公開データの検算を通したあと）に取りに行く。
  //   out.cards が起点なので、未公開カードのアセットは要求しない。
  await syncThumbnails(out.cards);
  await syncImages("立ち絵", ART_DIR, artItems(out.cards));
  await syncImages("イベントロゴ", LOGO_DIR, logoItems(out.events));

  console.log("完了");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
