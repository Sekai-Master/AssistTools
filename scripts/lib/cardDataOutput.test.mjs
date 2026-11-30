import { describe, expect, it } from "vitest";
import { settleGeneratedAt } from "./cardDataOutput.mjs";

/**
 * 中身が前回と同じなら generatedAt も前回のままにする（差分を出さない＝コミットしない＝Pages のデプロイを食わない）。
 * 1ファイルでも中身が変わったら、4ファイルとも今回の generatedAt にそろえる（フッターの「データ更新」は cards.json を読む）。
 */
describe("generatedAt の据え置き（settleGeneratedAt）", () => {
  const PREV = 1_000;
  const NOW = 2_000;
  const files = (now, extra = {}) => ({
    "cards.json": { cards: [{ id: 1 }], skills: [], generatedAt: now },
    "bonuses.json": { generatedAt: now, events: [{ id: 10 }], ...extra },
  });
  const textsOf = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));

  it("generatedAt 以外が同じなら、前回の本文をそのまま返す（changed=false）", () => {
    const r = settleGeneratedAt(files(NOW), textsOf(files(PREV)));
    expect(r.changed).toBe(false);
    expect(r.texts).toEqual(textsOf(files(PREV)));
  });

  it("1ファイルでも中身が変われば、全ファイルを今回の generatedAt で書く（changed=true）", () => {
    const r = settleGeneratedAt(files(NOW, { deckBonuses: [{ eventId: 10 }] }), textsOf(files(PREV)));
    expect(r.changed).toBe(true);
    expect(JSON.parse(r.texts["cards.json"]).generatedAt).toBe(NOW);
    expect(JSON.parse(r.texts["bonuses.json"]).generatedAt).toBe(NOW);
    expect(JSON.parse(r.texts["bonuses.json"]).deckBonuses).toEqual([{ eventId: 10 }]);
  });

  it("前回のファイルが無い・読めない・generatedAt が無いときは変わったものとして書く", () => {
    expect(settleGeneratedAt(files(NOW), { "cards.json": null, "bonuses.json": null }).changed).toBe(true);
    const broken = { ...textsOf(files(PREV)), "bonuses.json": "{壊れた" };
    expect(settleGeneratedAt(files(NOW), broken).changed).toBe(true);
    const noGen = { ...textsOf(files(PREV)), "cards.json": JSON.stringify({ cards: [{ id: 1 }], skills: [] }) };
    expect(settleGeneratedAt(files(NOW), noGen).changed).toBe(true);
  });

  it("前回に無かったファイルが増えたら変わったものとして書く", () => {
    const prev = textsOf(files(PREV));
    delete prev["bonuses.json"];
    expect(settleGeneratedAt(files(NOW), prev).changed).toBe(true);
  });

  it("並びだけが違う行も変わったものとして扱う（中身の比較は書き出す本文で行う）", () => {
    const prev = textsOf({ ...files(PREV), "cards.json": { cards: [{ id: 2 }, { id: 1 }], skills: [], generatedAt: PREV } });
    const now = { ...files(NOW), "cards.json": { cards: [{ id: 1 }, { id: 2 }], skills: [], generatedAt: NOW } };
    expect(settleGeneratedAt(now, prev).changed).toBe(true);
  });
});
