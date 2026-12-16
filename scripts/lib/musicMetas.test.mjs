import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_METAS_CHANGE,
  MAX_METAS_DROP,
  metaScoreFields,
  metasFromSnapshot,
  newSongsWithoutMetas,
  resolveMetas,
} from "./musicMetas.mjs";

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../public/MusicDatas");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf-8"));

// 1 行の形と項目名は music_metas.json のまま（sekai.best と Moesekai で同じ。2026-12 時点の配信データの値から）
const metaRow = (music_id, difficulty, base_score = 1.1) => ({
  music_id,
  difficulty,
  music_time: 120.5,
  event_rate: 114,
  base_score,
  base_score_auto: 0.7595,
  skill_score_solo: [0.03, 0.04, 0.05, 0.03, 0.06, 0.05],
  skill_score_auto: [0.02, 0.03, 0.04, 0.02, 0.04, 0.03],
  skill_score_multi: [0.03, 0.04, 0.05, 0.03, 0.09, 0.05],
  fever_score: 0.17,
});

const scoreEntry = (playLevel, baseScore = 1.1) => ({
  playLevel,
  noteCount: 500,
  ...metaScoreFields(metaRow(1, "x", baseScore)),
});
const nullEntry = (playLevel) => ({ playLevel, noteCount: 300, ...metaScoreFields(undefined) });

describe("metaScoreFields（musicScoreData.json の欄）", () => {
  it("6 桁に丸め、metas の行が無い譜面は全部 null", () => {
    expect(
      metaScoreFields({
        base_score: 1.0052491234,
        skill_score_solo: [0.1234567, 0.1, 0.1, 0.1, 0.1, 0.1],
        skill_score_auto: [0.1234567, "x", 0.1, 0.1, 0.1, 0.1],
        fever_score: Infinity,
      })
    ).toEqual({
      baseScore: 1.005249,
      skillScoreSolo: [0.123457, 0.1, 0.1, 0.1, 0.1, 0.1],
      baseScoreAuto: null,
      skillScoreAuto: null,
      skillScoreMulti: null,
      feverScore: null,
    });
    expect(Object.values(metaScoreFields(undefined)).every((v) => v === null)).toBe(true);
  });

  // 要素だけ null の配列を書くと、読む側（効率曲ランキングなど）の計算が NaN になる
  it("スキルの配列は、長さ 6 の有限の数の配列でなければ配列ごと null", () => {
    const solo = (a) => metaScoreFields({ skill_score_solo: a }).skillScoreSolo;
    expect(solo([0.1, 0.1, 0.1, 0.1, 0.1])).toBeNull();
    expect(solo([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1])).toBeNull();
    expect(solo([0.1, 0.1, 0.1, 0.1, 0.1, NaN])).toBeNull();
    expect(solo([0.1, 0.1, 0.1, 0.1, 0.1, null])).toBeNull();
    expect(solo([0.1, 0.1, 0.1, 0.1, 0.1, "0.1"])).toBeNull();
    expect(solo("0.1,0.1,0.1,0.1,0.1,0.1")).toBeNull();
  });

  // 欄ごとに違う値を置き、取り違え（skill_score_auto と skill_score_multi の入れ替えなど）を拾う。
  // ★ ほかのテストは組み立てと戻しの両方で同じ対応を使うので、対応そのものの誤りはここでしか拾えない
  it("欄の対応: metas の各欄が musicScoreData.json の決まった欄に入り、組み立てると元の欄に戻る", () => {
    const row = {
      music_id: 1,
      difficulty: "master",
      music_time: 101,
      event_rate: 102,
      base_score: 1.1,
      skill_score_solo: [0.11, 0.11, 0.11, 0.11, 0.11, 0.11],
      base_score_auto: 0.7,
      skill_score_auto: [0.22, 0.22, 0.22, 0.22, 0.22, 0.22],
      skill_score_multi: [0.33, 0.33, 0.33, 0.33, 0.33, 0.33],
      fever_score: 0.44,
    };
    const fields = metaScoreFields(row);
    expect(fields).toEqual({
      baseScore: 1.1,
      skillScoreSolo: row.skill_score_solo,
      baseScoreAuto: 0.7,
      skillScoreAuto: row.skill_score_auto,
      skillScoreMulti: row.skill_score_multi,
      feverScore: 0.44,
    });
    const back = metasFromSnapshot({ "001": { master: { playLevel: 26, noteCount: 900, ...fields } } }, [
      { id: "001", music_time: 101, event_rate: 102 },
    ]);
    expect(back).toEqual([row]);
  });

  // 書き出す欄の順は配信データの差分に出る（順が変わると全曲が変わったように見える）
  it("欄の順は baseScore・skillScoreSolo・baseScoreAuto・skillScoreAuto・skillScoreMulti・feverScore", () => {
    expect(Object.keys(metaScoreFields(undefined))).toEqual([
      "baseScore",
      "skillScoreSolo",
      "baseScoreAuto",
      "skillScoreAuto",
      "skillScoreMulti",
      "feverScore",
    ]);
  });
});

describe("metasFromSnapshot（コミット済みの配信データから metas を組み立てる）", () => {
  const snapshot = [
    { id: "001", title: "a", music_time: 120.5, event_rate: 114 },
    { id: "241", title: "b", music_time: null, event_rate: null },
  ];
  const scoreData = { "001": { easy: scoreEntry(5), master: scoreEntry(26, 1.16) }, "241": { easy: nullEntry(6) } };

  it("欄の名前を metas に戻し、曲の値（music_time・event_rate）を全部の行に持たせる", () => {
    const rows = metasFromSnapshot(scoreData, snapshot);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual(metaRow(1, "master", 1.16));
    expect(rows.every((r) => r.music_time === 120.5 && r.event_rate === 114)).toBe(true);
  });

  // 元から metas の行が無かった譜面（241 の全部・797 の NORMAL 以上など）。行を作ると、マスタからその難易度が
  // 消えた日に playLevel が null の譜面が残る
  it("欄が全部 null の譜面には行を作らない", () => {
    const rows = metasFromSnapshot({ ...scoreData, "001": { ...scoreData["001"], normal: nullEntry(10) } }, snapshot);
    expect(rows.map((r) => `${r.music_id}:${r.difficulty}`)).toEqual(["1:easy", "1:master"]);
  });

  it("難易度の行が無いのに曲の値がある曲は、難易度が null の行で曲の値だけを運ぶ", () => {
    const rows = metasFromSnapshot({ "001": { easy: nullEntry(5) } }, snapshot);
    expect(rows).toEqual([{ music_id: 1, difficulty: null, music_time: 120.5, event_rate: 114 }]);
  });

  it("どちらかが読めない形なら null（引き継げない）", () => {
    expect(metasFromSnapshot(null, snapshot)).toBeNull();
    expect(metasFromSnapshot([], snapshot)).toBeNull();
    expect(metasFromSnapshot(scoreData, null)).toBeNull();
    expect(metasFromSnapshot(scoreData, {})).toBeNull();
  });

  it("壊れた行（null・数でない id・難易度がオブジェクトでない）は捨てる", () => {
    const rows = metasFromSnapshot(
      { ...scoreData, abc: { easy: scoreEntry(5) }, "002": null, "003": { easy: null, hard: 3 } },
      [...snapshot, null, { id: "x" }]
    );
    expect(rows.map((r) => r.music_id)).toEqual([1, 1]);
  });

  // ★ 引き継いだ日に既存の曲の値が 1 つも変わらないことの検算。コミット済みの配信データ（このテストを走らせた時点の
  //   public/MusicDatas）から組み立て、refresh-music-data.js と同じ導き方で戻すと、元とそろう
  it("実際の配信データで、組み立てて戻すと元の値にそろう", () => {
    const realScores = readJson("musicScoreData.json");
    const realMusics = readJson("transformedMusics.json");
    const rows = metasFromSnapshot(realScores, realMusics);
    expect(rows.length).toBeGreaterThan(1000);

    const byMusic = new Map();
    for (const x of rows) {
      if (!byMusic.has(x.music_id)) byMusic.set(x.music_id, {});
      byMusic.get(x.music_id)[x.difficulty] = x;
    }
    let compared = 0;
    for (const [id, byDifficulty] of Object.entries(realScores)) {
      for (const [difficulty, d] of Object.entries(byDifficulty)) {
        // マスタから取る欄（playLevel・noteCount・isPlus）を除いた残りが metas から取る欄
        const scores = Object.fromEntries(
          Object.entries(d).filter(([key]) => !["playLevel", "noteCount", "isPlus"].includes(key))
        );
        expect(metaScoreFields(byMusic.get(Number(id))?.[difficulty]), `${id} ${difficulty}`).toEqual(scores);
        compared += 1;
      }
    }
    for (const m of realMusics) {
      const meta = rows.find((x) => x.music_id === Number(m.id));
      expect(meta ? meta.music_time : null, `${m.id} music_time`).toBe(m.music_time);
      expect(meta ? meta.event_rate : null, `${m.id} event_rate`).toBe(m.event_rate);
    }
    expect(compared).toBeGreaterThan(3000);
  });
});

describe("resolveMetas（取れた metas を使うか、直前の配信データから組み立てた値を使うか）", () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const rowsFor = (n) => ids.slice(0, n).map((id) => metaRow(id, "master"));
  const previous = rowsFor(10);

  it("取れたら取れた配列を使う", () => {
    const fetched = rowsFor(10);
    const r = resolveMetas(ids, fetched, previous);
    expect(r).toMatchObject({ source: "fetched", problem: null, fetchedCount: 10, previousCount: 10, changedCharts: 0, comparedCharts: 10 });
    expect(r.metas).toEqual(fetched);
  });

  // Moesekai の行は使わない欄（tap_count・pt_per_hour_* など）も持つ。書き出すのは決まった欄だけ
  it("取れた行は使う欄だけに作り直す", () => {
    const r = resolveMetas(ids, rowsFor(10).map((row) => ({ ...row, tap_count: 999, extra: "x" })), previous);
    expect(r.source).toBe("fetched");
    expect(r.metas).toEqual(rowsFor(10));
  });

  it("壊れた行は捨てて、残りを使う（1 行の壊れで全体を止めない）", () => {
    const fetched = [...rowsFor(10), null, 5, "x", [], { music_id: "6", difficulty: "master" }, { music_id: 3, difficulty: null }];
    const r = resolveMetas(ids, fetched, previous);
    expect(r).toMatchObject({ source: "fetched", problem: null, droppedRows: 6 });
    expect(r.metas).toEqual(rowsFor(10));
  });

  // そのまま transformedMusics.json に入る値。数でない・範囲の外の値を書かない
  it("曲の長さ・基礎点は、有限の数で範囲の中でなければ null", () => {
    const bad = [
      [Infinity, NaN],
      ["120", "114"],
      [-1, 0],
      [100000, 100000],
      [null, undefined],
      [{}, [114]],
    ];
    for (const [music_time, event_rate] of bad) {
      const r = resolveMetas([1], [{ ...metaRow(1, "master"), music_time, event_rate }], null);
      expect(r.metas[0], `${music_time} ${event_rate}`).toMatchObject({ music_time: null, event_rate: null });
    }
    // 今の配信データの両端（74.8〜323.9 秒・100〜130）と、範囲の端は通す
    for (const [music_time, event_rate] of [[74.8, 100], [323.9, 130], [1, 50], [3600, 300]]) {
      const r = resolveMetas([1], [{ ...metaRow(1, "master"), music_time, event_rate }], null);
      expect(r.metas[0]).toMatchObject({ music_time, event_rate });
    }
  });

  it("取れない（null）日は直前の値を使う", () => {
    const r = resolveMetas(ids, null, previous);
    expect(r).toMatchObject({ source: "previous", problem: "music_metas.json が取れない" });
    expect(r.metas).toBe(previous);
  });

  it("配列でない日も直前の値を使う", () => {
    const r = resolveMetas(ids, { message: "blocked" }, previous);
    expect(r).toMatchObject({ source: "previous", problem: "music_metas.json が配列でない" });
    expect(r.metas).toBe(previous);
  });

  it(`公開済みの曲のうち行のある曲が ${MAX_METAS_DROP * 100}% 以上減った日は直前の値を使う。空の配列もここで止まる`, () => {
    expect(resolveMetas(ids, rowsFor(9), previous).source).toBe("previous");
    expect(resolveMetas(ids, rowsFor(9), previous).problem).toBe("譜面の値のある曲が直前の 10曲から 9曲に減った");
    expect(resolveMetas(ids, [], previous).source).toBe("previous");
    // 1 曲減っただけ（20 曲中）なら取れた方を使う
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    const prev20 = twenty.map((id) => metaRow(id, "master"));
    expect(resolveMetas(twenty, prev20.slice(1), prev20).source).toBe("fetched");
  });

  // 取れた側に公開前の曲や壊れた行が多くても、数に混ぜて「減っていない」とみなさない
  it("数えるのは公開済みの曲の、使える行だけ", () => {
    const fetched = [...rowsFor(5), metaRow(900, "master"), metaRow(901, "master"), { music_id: "6", difficulty: "master" }, null];
    const r = resolveMetas(ids, fetched, previous);
    expect(r).toMatchObject({ source: "previous", fetchedCount: 5, previousCount: 10 });
  });

  it("直前の配信データも無いときは metas を null にする（呼ぶ側が止める）", () => {
    for (const prev of [null, []]) {
      const r = resolveMetas(ids, null, prev);
      expect(r.metas).toBeNull();
      expect(r.source).toBeNull();
      expect(r.problem).toBe("music_metas.json が取れない。直前の配信データからも組み立てられない");
    }
  });

  // musicScoreData.json だけが空（{}）でも、曲の値だけの行（難易度が null）は作られる。それで引き継ぐと全譜面のスコア欄が null になる
  it("直前の配信データに譜面の値のある曲が 1 つも無いときも metas を null にする", () => {
    const songOnly = metasFromSnapshot({}, [{ id: "001", music_time: 100, event_rate: 110 }]);
    expect(songOnly).toHaveLength(1);
    const r = resolveMetas(ids, null, songOnly);
    expect(r.metas).toBeNull();
    expect(r.previousCount).toBe(0);
  });

  it("直前の配信データが無くても、取れた配列はそのまま使う（今までどおり）", () => {
    const fetched = rowsFor(3);
    expect(resolveMetas(ids, fetched, null)).toMatchObject({ metas: fetched, source: "fetched", problem: null });
  });
});

// ★ 定期実行は人を通さず main へコミットする。取得先の取り違え・計算のやり直しで全体が動いた日は、取った値を使わない
describe(`resolveMetas の値の変化の関門（${MAX_METAS_CHANGE * 100}% を超える譜面で変わったら直前の値）`, () => {
  // 20 曲 × 1 譜面。直前の値は配信データと同じ形（6 桁に丸めた値）から組み立てる
  const ids = Array.from({ length: 20 }, (_, i) => i + 1);
  const snapshot = ids.map((id) => ({ id: String(id).padStart(3, "0"), music_time: 120.5, event_rate: 114 }));
  const scoreData = Object.fromEntries(ids.map((id) => [String(id).padStart(3, "0"), { master: scoreEntry(26) }]));
  const previous = metasFromSnapshot(scoreData, snapshot);
  const fetchedWith = (changes) => ids.map((id) => ({ ...metaRow(id, "master"), ...(changes[id] ?? {}) }));

  it("変わった譜面が 1 割以下なら取った値を使う（ゲーム側の難易度の調整）", () => {
    const r = resolveMetas(ids, fetchedWith({ 1: { base_score: 1.2 }, 2: { event_rate: 115 } }), previous);
    expect(r).toMatchObject({ source: "fetched", problem: null, comparedCharts: 20, changedCharts: 2 });
  });

  it("1 割を超えたら直前の値を引き継ぐ", () => {
    const r = resolveMetas(ids, fetchedWith({ 1: { base_score: 1.2 }, 2: { base_score: 1.2 }, 3: { music_time: 99 } }), previous);
    expect(r).toMatchObject({ source: "previous", comparedCharts: 20, changedCharts: 3 });
    expect(r.problem).toBe("既にある譜面の値が 3/20 譜面で変わった（10% を超えた）");
    expect(r.metas).toBe(previous);
  });

  // 直前の値は 6 桁に丸めてある。取った値（倍精度のまま）を丸めずに比べると、全譜面が「変わった」になる
  it("丸めの違いは変化に数えない", () => {
    const raw = ids.map((id) => ({ ...metaRow(id, "master"), base_score: 1.1000001234, fever_score: 0.17000000001 }));
    expect(resolveMetas(ids, raw, previous)).toMatchObject({ source: "fetched", changedCharts: 0 });
  });

  it("値があった欄が null になる・譜面ごと無くなるのは変化に数える", () => {
    // 曲の数の関門（1 割以上減った）には掛からない 1 曲だけを消す
    const fetched = fetchedWith({ 1: { skill_score_solo: [0.1, 0.1] }, 3: { event_rate: "114" } }).filter((r) => r.music_id !== 2);
    const r = resolveMetas(ids, fetched, previous);
    expect(r).toMatchObject({ source: "previous", fetchedCount: 19, changedCharts: 3 });
    expect(r.problem).toContain("3/20 譜面で変わった");
  });

  // 新曲の値が入る・直前に値の無かった譜面が埋まるのは変化ではない（分母にも入らない）
  it("新しい譜面と、直前に値の無かった譜面は数えない", () => {
    const moreIds = [...ids, 21, 22, 23];
    const fetched = [
      ...fetchedWith({}),
      ...[21, 22, 23].map((id) => metaRow(id, "master")),
      ...ids.slice(0, 5).map((id) => metaRow(id, "expert")),
    ];
    expect(resolveMetas(moreIds, fetched, previous)).toMatchObject({ source: "fetched", comparedCharts: 20, changedCharts: 0 });
  });

  it("直前に null だった曲の長さ・基礎点が埋まるのは変化ではない", () => {
    const blank = metasFromSnapshot(
      scoreData,
      snapshot.map((s) => ({ ...s, music_time: null, event_rate: null }))
    );
    expect(resolveMetas(ids, fetchedWith({}), blank)).toMatchObject({ source: "fetched", changedCharts: 0 });
  });

  it("公開前の曲の行は比べない", () => {
    const r = resolveMetas(ids.slice(0, 10), fetchedWith({ 15: { base_score: 2 }, 16: { base_score: 2 } }), previous);
    expect(r).toMatchObject({ source: "fetched", comparedCharts: 10, changedCharts: 0 });
  });
});

describe("newSongsWithoutMetas（metas の無い新曲）", () => {
  const song = (id, day) => ({ id, publishedAt: Date.UTC(2026, 11, day) });
  // 241 は昔の曲で、元から metas が無い
  const musics = [song(241, -999), song(1, 1), song(830, 10), song(837, 14), song(836, 15)];

  it("metas のある最新の曲より後に公開され、metas の無い曲だけを昇順で返す（元から無い 241 は数えない）", () => {
    const metas = [metaRow(1, "master"), metaRow(830, "easy")];
    expect(newSongsWithoutMetas(musics, metas)).toEqual([836, 837]);
  });

  // 引き継いだ 2 日目以降。837 は前の日の配信データに入っているが、まだ metas が無い
  it("前の日に配信データへ入った新曲も、metas が無い間は毎回数える", () => {
    const metas = metasFromSnapshot(
      { "001": { master: scoreEntry(26) }, "837": { master: nullEntry(28) } },
      [{ id: "001", music_time: 100, event_rate: 110 }, { id: "837", music_time: null, event_rate: null }]
    );
    expect(newSongsWithoutMetas([song(1, 1), song(837, 14)], metas)).toEqual([837]);
  });

  it("曲の値だけの行（難易度が null）がある曲は、metas がある曲として扱う", () => {
    expect(newSongsWithoutMetas([song(837, 14)], [{ music_id: 837, difficulty: null, music_time: 100 }])).toEqual([]);
  });

  it("metas のある最新の曲と同じ時刻に公開された曲も数える", () => {
    expect(newSongsWithoutMetas([song(1, 1), song(836, 14), song(837, 14)], [metaRow(1, "master"), metaRow(836, "master")])).toEqual([837]);
  });
});
