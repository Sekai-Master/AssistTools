/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  clampProfile,
  createProfile,
  formatProfileText,
  getActiveProfile,
  getProfiles,
  parseProfileText,
  removeProfile,
  resetProfilesForTest,
  setActiveProfile,
  updateProfile,
} from "./profiles";

beforeEach(() => {
  resetProfilesForTest();
});

describe("貼るだけ入力", () => {
  // Nori が普段使っている書き方。先頭スキル / スキル合計 / 総合力(万)。
  it("150/710/31.3 を読む", () => {
    expect(parseProfileText("150/710/31.3")).toEqual({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
    });
  });

  it("イベントボーナスまで書いてあれば読む", () => {
    expect(parseProfileText("150/710/31.3/170%")).toEqual({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
      bonus: 170,
    });
  });

  // ゲーム内やメモからのコピーは区切りが揃っていない。
  it.each([
    ["150 710 31.3", "空白"],
    ["150,710,31.3", "カンマ"],
    ["150、710、31.3", "読点"],
    ["150／710／31.3", "全角スラッシュ"],
    ["150% / 710 / 31.3万", "単位つき"],
    ["１５０/７１０/３１.３", "全角数字"],
  ])("%s（%s）も同じに読む", (text) => {
    expect(parseProfileText(text)).toMatchObject({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
    });
  });

  /**
   * ★ 総合力を 3 桁区切りの実数で書く人が居る（外部の監査 D-H2、2026-12-07）。
   *   以前は 313,000 のカンマを区切りとして読み、313（＝万とみなして 313 万）と 000（＝ボーナス 0）に
   *   割っていた。総合力が 10 倍・ボーナス 0 で保存される。
   *   見分け方: カンマ以外の区切り（/ ／ 、 空白）だけで 3 つ以上に分かれている文字列の中でだけ、
   *   `313,000` の形（1〜3 桁の後に「,3 桁」が続く）を 3 桁区切りとして詰める。
   */
  it.each([
    ["150/710/313,000/400%", "半角カンマ"],
    ["150/710/313，000/400%", "全角カンマ"],
    ["150 710 313,000 400", "空白区切り"],
    ["150、710、313,000、400%", "読点区切り"],
    ["１５０／７１０／３１３，０００／４００％", "全部全角"],
  ])("%s（%s）は 3 桁区切りの総合力として読む", (text) => {
    expect(parseProfileText(text)).toEqual({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
      bonus: 400,
    });
  });

  // 3 桁区切りを読むようにしても、カンマを区切りに使う書き方は今までどおり読む。
  it.each([
    ["150，710，31.3", "全角カンマ区切り"],
    ["150, 710, 31.3", "カンマ＋空白"],
    ["150,710,31.3,170", "カンマ区切りでボーナスまで"],
    ["150/710,31.3", "区切りが混在"],
    ["150,710 31.3", "カンマと空白が混在（710 は 3 桁だが詰めない）"],
  ])("%s（%s）はカンマを区切りとして読む", (text) => {
    expect(parseProfileText(text)).toMatchObject({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
    });
  });

  /**
   * ★ PR #312 のレビューで見つかった退行（2026-12-07）。「先頭スキル,スキル合計」の組（150,710）も
   *   3 桁区切りの形に当てはまるので、ほかの区切りで 3 欄以上あると 150710 に詰めて、
   *   スキル合計に総合力・総合力にボーナスがずれていた。詰めてよいのは、先頭の 2 欄にカンマが無く、
   *   総合力より後ろの欄だけ。
   */
  it.each([
    ["150,710 31.3 170%", { skillLeader: 150, skillTotal: 710, power: 313000, bonus: 170 }],
    ["150,710/31.3/170%", { skillLeader: 150, skillTotal: 710, power: 313000, bonus: 170 }],
    ["120,600 33.6 250", { skillLeader: 120, skillTotal: 600, power: 336000, bonus: 250 }],
  ])("%s は先頭の 2 つをカンマの区切りとして読む（150,710 を 3 桁区切りにしない）", (text, expected) => {
    expect(parseProfileText(text)).toEqual(expected);
  });

  it("3 桁区切りが 2 つ以上続く総合力も読む", () => {
    expect(parseProfileText("150/710/1,234,567")).toEqual({
      skillLeader: 150,
      skillTotal: 710,
      power: 1_234_567,
    });
    expect(parseProfileText("150 710 313,000")).toEqual({
      skillLeader: 150,
      skillTotal: 710,
      power: 313000,
    });
  });

  // ★ カンマしか無い文字列は、区切りと 3 桁区切りを見分けられない（150,710,313 は
  //   「150・710・313 万」とも読める）。ここは今までどおりカンマを全部区切りとして読む。
  it("カンマしか無い文字列は今までどおり全部区切りとして読む", () => {
    expect(parseProfileText("150,710,313,000")).toMatchObject({
      skillLeader: 150,
      skillTotal: 710,
      power: 3_130_000,
      bonus: 0,
    });
  });

  // ★ 総合力は「万」で書く人と実数で書く人が居る。1000未満なら万とみなす
  //   （総合力が1000未満は実運用で起こらない）。
  it("総合力は万でも実数でも同じ値になる", () => {
    expect(parseProfileText("150/710/31.3")?.power).toBe(313000);
    expect(parseProfileText("150/710/313000")?.power).toBe(313000);
  });

  it("数が足りなければ読まない（部分的に埋めない）", () => {
    expect(parseProfileText("150/710")).toBeNull();
    expect(parseProfileText("")).toBeNull();
    expect(parseProfileText("よくわからない文字列")).toBeNull();
  });

  it("読んだものは貼り付けられる形へ戻せる", () => {
    const p = parseProfileText("150/710/31.3/170")!;
    expect(formatProfileText(p)).toBe("150/710/31.3/170%");
    expect(parseProfileText(formatProfileText(p))).toEqual(p);
  });
});

describe("値の検証", () => {
  // 貼り付けも localStorage も外部由来。ありえない値は捨てて未入力に戻す。
  it("範囲外・NaN は落とす", () => {
    expect(clampProfile({ power: -1 })).toEqual({});
    expect(clampProfile({ power: 99_999_999 })).toEqual({});
    expect(clampProfile({ taki: 99 })).toEqual({});
    expect(clampProfile({ bonus: Number.NaN })).toEqual({});
  });

  it("正しい値は素通しする", () => {
    const ok = { power: 313000, bonus: 170, skillLeader: 150, skillTotal: 710, taki: 5 };
    expect(clampProfile(ok)).toEqual(ok);
  });
});

describe("編成の出し入れ", () => {
  it("作ると選択中になる", () => {
    const a = createProfile("メイン", { power: 313000 });
    expect(getProfiles()).toHaveLength(1);
    expect(getActiveProfile()?.id).toBe(a.id);
  });

  it("名前が空でも通し番号で埋める", () => {
    expect(createProfile("  ").name).toBe("編成1");
  });

  it("複数持てて、選び替えられる", () => {
    const a = createProfile("メイン");
    const b = createProfile("チャレライ用");
    expect(getActiveProfile()?.id).toBe(b.id);
    setActiveProfile(a.id);
    expect(getActiveProfile()?.name).toBe("メイン");
  });

  it("更新は id と並び順を書き換えない", () => {
    const a = createProfile("メイン", { power: 100000 });
    updateProfile(a.id, { power: 313000, id: "偽", order: 99 } as never);
    const got = getProfiles()[0];
    expect(got.id).toBe(a.id);
    expect(got.order).toBe(0);
    expect(got.power).toBe(313000);
  });

  it("選択中を消したら別のものへ移る（選択が宙に浮かない）", () => {
    const a = createProfile("メイン");
    const b = createProfile("予備");
    setActiveProfile(b.id);
    removeProfile(b.id);
    expect(getActiveProfile()?.id).toBe(a.id);
    expect(getProfiles()).toHaveLength(1);
  });

  it("全部消したら選択なしになる", () => {
    const a = createProfile("メイン");
    removeProfile(a.id);
    expect(getActiveProfile()).toBeNull();
  });

  it("消したあとも並び順が詰まる", () => {
    const a = createProfile("1");
    createProfile("2");
    createProfile("3");
    removeProfile(a.id);
    expect(getProfiles().map((p) => p.order)).toEqual([0, 1]);
  });
});
