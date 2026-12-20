/**
 * この端末に保存しているものの台帳。
 *
 * ★ **保存キーを新設したらここに足す。** 一覧・削除（StoredDataPanel）と
 *   書き出し・取り込み（BackupPanel）が両方ここを見ている。足し忘れると
 *   「保存されているのに設定画面から見えない・移せない」データができる。
 *
 * ★ キーは各ツールが持っている実体をそのまま並べている。命名が揃っていないのは
 *   歴史的経緯で、揃えると保存済みデータが読めなくなるため触っていない。
 *
 * ★ label / note は **プライバシーポリシーの「ブラウザに保存される情報」の表**にも
 *   そのまま出る（src/pages/legal/PrivacyPage.tsx）。設定画面だけを見て
 *  「このページで〜」と書くと、ポリシー側で別のページを指してしまう。
 *   note は置かれる場所に依存しない書き方にすること。
 */
import { MOTION_LABEL, MOTION_SETTINGS, type MotionSetting } from "../../../motion/plan";
import { THEME_LABEL, THEMES, type Theme } from "../../../lib/theme";
import { BINGO_STORAGE_KEY, summarizeSavedBingo } from "../../bingo/bingoStorage";
import { ODAI_PINS_STORAGE_KEY, summarizeSavedPins } from "../../bingo/odaiPinStorage";
import { SONG_PINS_STORAGE_KEY, summarizeSavedSongPins } from "../../bingo/songPinStorage";
import { MULTI_STORAGE_KEY, summarizeSavedMulti } from "../../bingo/multiStorage";
import { PLAYED_STORAGE_KEY, summarizeSavedPlayed } from "../../bingo/playedStorage";
import { ANALYZER_STORAGE_KEY, summarizeSavedRun } from "../../analyzer/input/answerStorage";

export interface StoredItem {
  key: string;
  label: string;
  note: string;
  /** 中身の要約。実質空なら null を返す（＝一覧に出さない）。 */
  summarize: (raw: string) => string | null;
}

/** 壊れた内容でも「消す」導線は出したいので、読めない場合は null にしない。 */
export const BROKEN = "内容を読み取れませんでした";

/** 配列で持っているもの（プラン・履歴）。 */
const countEntries =
  (unit: string) =>
  (raw: string): string | null => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return BROKEN;
      return parsed.length === 0 ? null : `${parsed.length} ${unit}`;
    } catch {
      return BROKEN;
    }
  };

/** オブジェクトで持っているもの（カードごと・キャラごとの設定）。 */
const countKeys =
  (unit: string) =>
  (raw: string): string | null => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return BROKEN;
      const n = Object.keys(parsed).length;
      return n === 0 ? null : `${n} ${unit}`;
    } catch {
      return BROKEN;
    }
  };

/** 選択肢のどれかを文字列で持っているもの（各種設定）。 */
const pickLabel =
  <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  (raw: string): string | null =>
    (values as readonly string[]).includes(raw) ? labels[raw as T] : BROKEN;

/**
 * ランキングの入力。保存時に必ずバージョン `v` が入るので、
 * それ以外のキーが1つも無ければ「まだ何も入力していない」とみなす。
 */
function summarizeRanking(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return BROKEN;
    const keys = Object.keys(parsed).filter((k) => k !== "v");
    return keys.length === 0 ? null : `${keys.length} 項目`;
  } catch {
    return BROKEN;
  }
}

/**
 * マイセカイ図鑑の絞り込み。**既定から変えた項目だけ**数える。
 * 保存形はキー数が固定なので、素直に Object.keys を数えると常に同じ数が出て、
 * 何も設定していない人の画面にも項目が並んでしまう。
 */
function summarizeMysekaiFilters(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return BROKEN;
    const s = parsed as Record<string, unknown>;
    let n = 0;
    if (typeof s.charId === "number") n++;
    if (Array.isArray(s.kinds) && s.kinds.length > 0) n++;
    if (typeof s.mainGenreId === "number") n++;
    // 既定と違うものだけ数える（DEFAULT_FILTER: reactiveOnly=true / 他は false）。
    if (s.reactiveOnly === false) n++;
    if (s.sketchableOnly === true) n++;
    if (s.actionOnly === true) n++;
    if (s.owned === "owned" || s.owned === "unowned") n++;
    if (typeof s.sort === "string" && s.sort !== "name") n++;
    if (s.desc === true) n++;
    return n === 0 ? null : `${n} 項目`;
  } catch {
    return BROKEN;
  }
}

export const STORED_ITEMS: StoredItem[] = [
  {
    key: "sekaimaster:profiles:v1",
    label: "編成",
    note: "設定画面で登録した総合力・ボーナスなど",
    summarize: countEntries("件"),
  },
  {
    key: "sekaimaster:plans:v1",
    label: "周回プラン",
    note: "「周回プラン」で名前を付けて保存したもの",
    summarize: countEntries("件"),
  },
  {
    // 「編成ビルダー」の保存キー（src/pages/deck/lib/deckStore.ts の DECK_STORAGE_KEYS）。
    key: "sekaimaster:deck:decks:v1",
    label: "編成ビルダーの編成",
    note: "「編成ビルダー」で名前を付けて保存したカード5枚の組み合わせ",
    summarize: countEntries("件"),
  },
  {
    key: "sekaimaster:deck:cards:v1",
    label: "カードの育成状態",
    note: "レベル・特訓・マスターランク・サイドストーリーなど（カードごと）",
    summarize: countKeys("枚"),
  },
  {
    key: "sekaimaster:deck:player:v1",
    label: "プレイヤー設定（編成ビルダー）",
    note: "エリアアイテム効果・キャラクターランク・ゲート・家具・称号",
    summarize: countKeys("項目"),
  },
  {
    key: "tweetGenerator.history",
    label: "ついぼの入力履歴",
    note: "「ついぼジェネレーター」で保存した募集内容",
    summarize: countEntries("件"),
  },
  {
    key: ANALYZER_STORAGE_KEY,
    label: "ポイント調整アナライザーの前回の入力",
    note: "「ポイント調整アナライザー」で最後に計算した現在・目標ポイント、イベントボーナス、やり方の設定（マイセカイ・ラストプレイ・スコア上限）と、その日時",
    summarize: (raw) => summarizeSavedRun(raw, BROKEN),
  },
  {
    key: "sekai-master:ranking-inputs",
    label: "ランキングの入力",
    note: "「効率曲ランキング」の総合力・イベントボーナスなど",
    summarize: summarizeRanking,
  },
  {
    key: "sekaimaster:mysekai:filters:v1",
    label: "マイセカイ図鑑の絞り込み",
    note: "「マイセカイ リアクション図鑑」で選んだキャラ・絞り込み・並び順",
    // ★ countKeys は使えない。保存形が常に同じキー数なので「8 項目」から動かず、
    //   何も設定していない状態でも一覧に出てしまう。既定から変えた数を数える。
    summarize: summarizeMysekaiFilters,
  },
  {
    key: "sekaimaster:mysekai:owned:v1",
    label: "マイセカイ図鑑の進み具合",
    note: "「マイセカイ リアクション図鑑」で印を付けた、持っている家具・見た会話・ほしいものリスト",
    summarize: (raw) => {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return BROKEN;
        const { ids, seen, wish } = parsed as { ids?: unknown; seen?: unknown; wish?: unknown };
        // 家具・会話・ほしいものは別々に数える（どれか1つだけ付けている状態が普通にある）。
        const n = Array.isArray(ids) ? ids.length : 0;
        const m = Array.isArray(seen) ? seen.length : 0;
        // ★ wish は v1.14 で足した。古い保存には無いので、無くても壊れ扱いにしない。
        const w = Array.isArray(wish) ? wish.length : 0;
        if (!Array.isArray(ids) && !Array.isArray(seen)) return BROKEN;
        if (n === 0 && m === 0 && w === 0) return null;
        return [
          n > 0 ? `家具 ${n} 件` : null,
          m > 0 ? `会話 ${m} 件` : null,
          w > 0 ? `ほしいもの ${w} 件` : null,
        ]
          .filter(Boolean)
          .join(" / ");
      } catch {
        return BROKEN;
      }
    },
  },
  {
    key: "sekaimaster:lap:v1",
    label: "周回ラップ計測の記録",
    note: "「周回ラップ計測」で測ったタップの時刻・曲・焚き数など",
    summarize: (raw) => {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return BROKEN;
        const marks = (parsed as { marks?: unknown }).marks;
        if (!Array.isArray(marks)) return BROKEN;
        // マークは「区間の境目」なので、周回数は1つ少ない。
        const laps = Math.max(0, marks.length - 1);
        return laps === 0 ? null : `${laps} 周ぶん`;
      } catch {
        return BROKEN;
      }
    },
  },
  {
    key: "sekaimaster:lap:runs:v1",
    label: "周回ラップ計測の保存した記録",
    note: "「周回ラップ計測」で終了して保存した1回ぶんの記録（開始・終了時刻とラップ）",
    summarize: countEntries("件"),
  },
  {
    key: BINGO_STORAGE_KEY,
    label: "BINGOカードの途中経過",
    note: "「BINGOカードジェネレーター」で作ったカードと、埋めたマス（お題ビンゴ・曲名ビンゴ 1 枚ずつ）",
    summarize: (raw) => summarizeSavedBingo(raw, BROKEN),
  },
  {
    key: ODAI_PINS_STORAGE_KEY,
    label: "BINGOの入れたいお題",
    note: "「BINGOカードジェネレーター」のお題ビンゴで、作るカードに必ず入れるように選んだお題（5 つまで）",
    summarize: (raw) => summarizeSavedPins(raw, BROKEN),
  },
  {
    key: SONG_PINS_STORAGE_KEY,
    label: "BINGOの入れたい曲",
    note: "「BINGOカードジェネレーター」の曲名ビンゴで、作るカードに必ず入れるように選んだ曲（24 曲まで）",
    summarize: (raw) => summarizeSavedSongPins(raw, BROKEN),
  },
  {
    key: MULTI_STORAGE_KEY,
    label: "BINGOのまとめて遊ぶカード",
    note: "「BINGOカードジェネレーター」のまとめて遊ぶで並べたカード（5 枚まで）と、名前・埋めたマス・列の数",
    summarize: (raw) => summarizeSavedMulti(raw, BROKEN),
  },
  {
    key: PLAYED_STORAGE_KEY,
    label: "BINGOの遊んだ曲",
    note: "「BINGOカードジェネレーター」で埋めると決めた曲と、その時刻・その曲で埋めたマス（1000 曲まで）",
    summarize: (raw) => summarizeSavedPlayed(raw, BROKEN),
  },
  {
    key: "sekaimaster:motion:v1",
    label: "画面遷移の設定",
    note: "設定画面で選んだ段階",
    summarize: pickLabel<MotionSetting>(MOTION_SETTINGS, MOTION_LABEL),
  },
  {
    key: "sekaimaster:theme:v1",
    label: "配色の設定",
    note: "設定画面で選んだ配色",
    summarize: pickLabel<Theme>(THEMES, THEME_LABEL),
  },
];

export const STORED_ITEM_BY_KEY = new Map(STORED_ITEMS.map((i) => [i.key, i]));
