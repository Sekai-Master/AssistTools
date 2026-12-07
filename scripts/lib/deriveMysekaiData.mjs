/**
 * マイセカイの家具と「キャラの反応」を結び直す純関数群。
 * 取得と書き出しは refresh-mysekai-data.mjs 側、判断はここ（deriveCardData.mjs と同じ分担）。
 *
 * ★★ この表には未公開判定に使える日付欄が無い。★★
 *   カード・イベントは publishedAt / startAt があるので `published = at <= now` で切れるが、
 *   mysekaiFixtures の列は26個すべて確認して**日付が1つも無い**（2026-08-17 実測）。
 *   mysekaiBlueprintTerms は期間限定配布の125件しか持たず、全1,462件の設計図を覆えない。
 *   したがって deriveCardData.mjs の auditLeaks() に相当する検算は**原理的に書けない**。
 *   Nori 判断（2026-08-17）で全件を出力するが、画面側は既定で「反応あり」に絞る。
 *   将来マスタに releaseAt 相当が入ったら、ここに published 判定を足すこと。
 *   代わりの関所が 2 つある: 画像がまだ配信されていない家具は出さない（withoutUnreleased）と、
 *   誕生日の家具は誕生日パーティーの開始（birthdayParties.startAt）より前は出さない（birthdayHolds。家具の表の外にある日付）。
 *
 * 「反応」には別物が3種類ある。重なるが一致しない（実測 A∩B=143 / B∩C=258 / A∩C=99）。
 *   A. キャラアクション … 家具の isGameCharacterAction。キャラがその家具でモーションする
 *   B. 固有会話       … その家具を置くと発生する専用会話。条件テーブル経由で結ぶ
 *   C. 共通反応       … キャラごとの好み（positive / normal）。家具グループ単位
 */

/** 会話の発火条件のうち、家具を指すもの。他に読了エピソード・天候・訪問回数がある。 */
const FIXTURE_CONDITION = "mysekai_fixture_id";

/** mysekaiGameCharacterUnitGroups が持つキャラ枠。1〜5人のグループがある。 */
const UNIT_SLOTS = [
  "gameCharacterUnitId1",
  "gameCharacterUnitId2",
  "gameCharacterUnitId3",
  "gameCharacterUnitId4",
  "gameCharacterUnitId5",
];

/** 数値として使える id だけ通す（マスタの型揺れ・文字列混入を弾く）。 */
function toId(v) {
  const n = typeof v === "string" ? Number(v) : v;
  return Number.isInteger(n) ? n : null;
}

function fullName(c) {
  return `${c.firstName ?? ""}${c.givenName ?? ""}`.trim();
}

/**
 * gameCharacterUnitId → gameCharacterId の対応。
 *
 * ★ 1人のキャラが複数の unit を持つ（ミクは VIRTUAL SINGER と各ユニットぶんの行がある）。
 *   反応を「キャラ単位」で見せたいので、ここで unit を潰してキャラに寄せる。
 *   潰さないとミクが6人に分裂して見える。
 */
function buildUnitToChara(gameCharacterUnits) {
  const map = new Map();
  for (const u of gameCharacterUnits ?? []) {
    const id = toId(u?.id);
    const chara = toId(u?.gameCharacterId);
    if (id != null && chara != null) map.set(id, chara);
  }
  return map;
}

/**
 * キャラID → メンバーカラー。
 * ★ 同じキャラは所属ユニットが違っても同じ色を持つ（実測で確認）。最初に出たものを採る。
 */
function buildCharaColor(gameCharacterUnits) {
  const map = new Map();
  for (const u of gameCharacterUnits ?? []) {
    const chara = toId(u?.gameCharacterId);
    if (chara == null || map.has(chara)) continue;
    if (typeof u.colorCode === "string" && u.colorCode) map.set(chara, u.colorCode);
  }
  return map;
}

/** unitGroupId → キャラIDの配列（重複排除済み）。 */
function buildGroupToCharas(unitGroups, unitToChara) {
  const map = new Map();
  for (const g of unitGroups ?? []) {
    const id = toId(g?.id);
    if (id == null) continue;
    const charas = new Set();
    for (const slot of UNIT_SLOTS) {
      const unitId = toId(g[slot]);
      if (unitId == null) continue;
      const chara = unitToChara.get(unitId);
      if (chara != null) charas.add(chara);
    }
    map.set(id, charas);
  }
  return map;
}

/**
 * 会話の conditionGroupId → その会話が要求する家具IDの配列。
 *
 * conditionGroups は (groupId, conditionId) の対応表で、1グループが複数条件を持つ（AND）。
 * 家具以外の条件（読了エピソード等）は無視し、家具条件だけ拾う。
 */
function buildConditionGroupToFixtures(talkConditions, talkConditionGroups) {
  const condType = new Map();
  for (const c of talkConditions ?? []) {
    const id = toId(c?.id);
    if (id == null) continue;
    condType.set(id, c);
  }

  const map = new Map();
  for (const row of talkConditionGroups ?? []) {
    const groupId = toId(row?.groupId);
    const condId = toId(row?.mysekaiCharacterTalkConditionId);
    if (groupId == null || condId == null) continue;
    const cond = condType.get(condId);
    if (!cond || cond.mysekaiCharacterTalkConditionType !== FIXTURE_CONDITION) continue;
    const fixtureId = toId(cond.mysekaiCharacterTalkConditionTypeValue);
    if (fixtureId == null) continue;
    if (!map.has(groupId)) map.set(groupId, []);
    map.get(groupId).push(fixtureId);
  }
  return map;
}

/**
 * 家具条件を2つ以上持つ条件グループの数。
 *
 * ★ 条件グループは **AND**（全部満たして初めて会話が出る）だが、collectTalks は
 *   家具ごとにばらして数える＝ OR として展開している。現在のマスタには
 *   家具条件を2つ以上持つグループが1件も無いので実害が出ていないだけ。
 *   「家具Aと家具Bの両方を置くと発生する会話」が入ったら、総数が水増しされ、
 *   AとBがそれぞれ単独で発生するように見える。増えたら気づけるように数える。
 */
function countMultiFixtureGroups(conditionGroupToFixtures) {
  let n = 0;
  for (const fixtureIds of conditionGroupToFixtures.values()) {
    if (fixtureIds.length > 1) n += 1;
  }
  return n;
}

/**
 * B: 固有会話を家具ごとに集計する。
 *
 * ★ 会話は1〜5人のグループで発生する（実測: 1人56 / 2人240 / 3人620 / 4人1065 / 5人1266）。
 *   グループ会話の参加者を**全員** talkChars に展開しないと、キャラ単体で絞ったときに
 *   「2人会話にしか出ないキャラ」が丸ごと漏れる。
 */
function collectTalks(talks, groupToCharas, conditionGroupToFixtures) {
  /** fixtureId → { perChara:Map<charaId,{total,solo}>, count:number, maxParty:number } */
  const byFixture = new Map();
  for (const t of talks ?? []) {
    const fixtureIds = conditionGroupToFixtures.get(toId(t?.mysekaiCharacterTalkConditionGroupId));
    if (!fixtureIds || fixtureIds.length === 0) continue;
    const charas = groupToCharas.get(toId(t?.mysekaiGameCharacterUnitGroupId)) ?? new Set();
    // ★ 会話は1〜5人のグループで発生する。**ひとりで喋る会話と、誰かと居ないと
    //   始まらない会話は別物**で、家具を置く動機がまるで違う（ソロが無い家具は
    //   その子ひとりを訪ねても何も起きない）。人数を持って区別できるようにする。
    const solo = charas.size === 1;
    for (const fid of fixtureIds) {
      let entry = byFixture.get(fid);
      if (!entry) {
        entry = { perChara: new Map(), count: 0, maxParty: 0, parties: new Set() };
        byFixture.set(fid, entry);
      }
      entry.count += 1;
      entry.maxParty = Math.max(entry.maxParty, charas.size);
      // ★ 「誰が居るときの会話か」を持つ。同じ家具でも「司ひとり」と「司＋類」は
      //   別の条件で、揃えないと始まらない組がある。構成は重複を除いて持つ
      //   （実測でユニーク5,251件・素朴なJSONで27KB なので、丸ごと持って構わない）。
      if (charas.size > 0) entry.parties.add(sortedIds(charas).join(","));
      // ★ **キャラごとの本数を持つ。** 家具単位の総数をキャラ選択中の画面に出すと、
      //   「フレンチスタイルのソファ 91本」のうち一歌のぶんは4〜6本しかないのに
      //   91と表示されてしまう（実測で総数は本人分の19倍になった）。
      for (const c of charas) {
        const cur = entry.perChara.get(c) ?? { total: 0, solo: 0 };
        cur.total += 1;
        if (solo) cur.solo += 1;
        entry.perChara.set(c, cur);
      }
    }
  }
  return byFixture;
}

/**
 * C: 共通反応（好み）を家具ごとに集計する。
 * キャラ×タイプ(positive/normal) が家具グループを指し、そのグループに属する家具すべてが対象。
 */
function collectCommons(fixtureCommons, fixtureCommonGroups, unitToChara) {
  const groupToFixtures = new Map();
  for (const row of fixtureCommonGroups ?? []) {
    const groupId = toId(row?.groupId);
    const fixtureId = toId(row?.mysekaiFixtureId);
    if (groupId == null || fixtureId == null) continue;
    if (!groupToFixtures.has(groupId)) groupToFixtures.set(groupId, []);
    groupToFixtures.get(groupId).push(fixtureId);
  }

  /** fixtureId → { like:Set, normal:Set } */
  const byFixture = new Map();
  /** 複数ユニットぶんの定義を持つキャラ（＝合成が起きたキャラ）。 */
  const multiUnit = new Map();
  const seenUnitsPerChara = new Map();

  for (const c of fixtureCommons ?? []) {
    const unitId = toId(c?.gameCharacterUnitId);
    const chara = unitToChara.get(unitId);
    if (chara == null) continue;

    // ★ 好みは **gameCharacterUnit 単位**で定義されている（会話とは粒度が違う）。
    //   ミクだけ5ユニットぶんの行を持ち、それぞれ別の家具グループを指す。
    //   キャラ単位に潰すのは重複排除ではなく**別プロファイルの合成**なので、
    //   合成が起きたキャラを記録して呼び出し側が注記できるようにする。
    if (!seenUnitsPerChara.has(chara)) seenUnitsPerChara.set(chara, new Set());
    const units = seenUnitsPerChara.get(chara);
    units.add(unitId);
    if (units.size > 1) multiUnit.set(chara, units.size);

    const fixtures = groupToFixtures.get(
      toId(c?.mysekaiCharacterTalkFixtureCommonMysekaiFixtureGroupId)
    );
    if (!fixtures) continue;
    const positive = c.mysekaiCharacterTalkFixtureCommonType === "positive";
    for (const fid of fixtures) {
      let entry = byFixture.get(fid);
      if (!entry) {
        entry = { like: new Set(), normal: new Set() };
        byFixture.set(fid, entry);
      }
      (positive ? entry.like : entry.normal).add(chara);
    }
  }

  // ★ 合成の結果、同じキャラが positive と normal の両方に入る家具が出る
  //   （あるセカイのミクは好きで、別のセカイのミクは無関心）。実測で128件。
  //   両方に居ると画面が「お気に入り」と断言してしまうので、**強い方（positive）を残す**。
  for (const entry of byFixture.values()) {
    for (const chara of entry.like) entry.normal.delete(chara);
  }

  return { byFixture, multiUnit };
}

/**
 * 家具ID → その家具でアクションするキャラの集合（会話を伴わないぶん）。
 *
 * ★★ `isGameCharacterAction` は「アクション対象になりうる」という**家具の印**でしかなく、
 *   誰が動くかは持たない。**誰が動くかは別の表にある**——
 *   `mysekaiCharacterTalkNoTalkMysekaiFixtureActions`（1,529行）が
 *   gameCharacterUnitId × mysekaiFixtureId を持っている。
 *   実測でフラグ182件に対しデータは84種類、**フラグ true でデータ無しが120件、
 *   データありでフラグ false が22件**あり、両者は一致しない。
 *   会話を伴うアクション（ソファに座って喋る等）は会話側(talks)に出るので、
 *   画面はこの2つを合わせて「誰が使うか」を示す。
 */
function collectActions(rows, unitToChara) {
  const byFixture = new Map();
  for (const r of rows ?? []) {
    const fid = toId(r?.mysekaiFixtureId);
    const chara = unitToChara.get(toId(r?.gameCharacterUnitId));
    if (fid == null || chara == null) continue;
    if (!byFixture.has(fid)) byFixture.set(fid, new Set());
    byFixture.get(fid).add(chara);
  }
  return byFixture;
}

/**
 * craftTargetId（家具ID）→ 設計図。
 *
 * ★ `mysekai_canvas` も**家具IDの名前空間を共有している**（craftTargetId 439〜444 が
 *   家具表の type="canvas" の6件と完全一致）。これを弾くと壁掛けキャンバスが
 *   「設計図なし」と表示され、実際は模写できるのに模写フィルタから消える。
 *   一方 `mysekai_tool` の 1〜10 は**道具側の別の名前空間**で、家具の小さいIDと
 *   偶然ぶつかるだけなので必ず除外する。
 */
const FIXTURE_CRAFT_TYPES = new Set(["mysekai_fixture", "mysekai_canvas"]);

function buildBlueprints(blueprints) {
  const map = new Map();
  for (const b of blueprints ?? []) {
    if (!FIXTURE_CRAFT_TYPES.has(b?.mysekaiCraftType)) continue;
    const target = toId(b?.craftTargetId);
    if (target == null) continue;
    map.set(target, b);
  }
  return map;
}

/**
 * サムネイルの保存名（拡張子なし）。
 *
 * ★ 内装（surface_appearance）は **assetbundleName が壁紙と床で共通**で、
 *   配信元は `tex_{ab}_{layout}_1.png` と向きで別画像を出し分けている。
 *   assetbundleName だけを名前にすると壁紙と床が同じファイルに落ち、**後勝ちで
 *   上書きされて片方が別物の絵になる**（実測で31種類・のべ77件が該当）。向きも名前に含める。
 */
function thumbName(f) {
  const ab = f?.assetbundleName;
  if (typeof ab !== "string" || !ab) return undefined;
  if (f.mysekaiFixtureType === "surface_appearance") {
    const layout = f.mysekaiSettableLayoutType;
    return typeof layout === "string" && layout ? `${ab}_${layout}` : ab;
  }
  return ab;
}

/** id → name の一覧。UI のフィルタ表示に使う。 */
function genreList(rows) {
  const out = [];
  for (const g of rows ?? []) {
    const id = toId(g?.id);
    if (id == null || typeof g.name !== "string") continue;
    out.push({ id, name: g.name });
  }
  return out;
}

const sortedIds = (set) => [...set].sort((a, b) => a - b);

/**
 * 派生データを作る。
 *
 * @param {object} src 取得したマスタ（refresh-mysekai-data.mjs の SOURCES と同じキー）
 * @param {number} now 生成時刻（ミリ秒）。取得中に日をまたいでも揺れないよう呼び出し側で固定する
 */
/**
 * 同じ会話が複数の家具で起きる組を洗い出す。
 *
 * ★★ なぜ要るか ★★
 * ソファ・オーディオ・花壇・彫刻の左右など、**別の家具なのに中身が同じ会話**がある。
 * 片方で見たらもう片方も見たはずなのに、画面上は未回収のまま残っていた
 * （Nori 指摘 2026-08-18。例: ロマンティックガーデンの彫刻/右・左）。
 *
 * ★★ 巻き込まない条件 ★★
 * ソファ類は「どのソファでも起きる共通会話」に加えて**各自固有の会話も持つ**。
 * 共通が1つでもあれば連動させると、**見ていない固有会話まで既読になる**。
 * そこで **(家具, 顔ぶれ) の会話集合が完全に一致する組だけ**を連動対象にする。
 * 集合が同じなら「片方を見た＝もう片方も見た」が厳密に成り立つ。
 *
 * 実測（2026-08-18）: (家具,顔ぶれ) 5,251 件のうち、完全一致で複数家具に
 * またがるのは **179 組・690 件・家具29件**。
 *
 * 会話の同一性は `characterArchiveMysekaiCharacterTalkGroupId` で見る
 * （アーカイブ上で同じ会話としてまとめられる単位。`lua` で見ても同じ結果になる）。
 */
function collectTalkLinks(talks, groupToCharas, conditionGroupToFixtures) {
  /** `家具:顔ぶれ` → 会話IDの集合 */
  const arcs = new Map();
  for (const t of talks ?? []) {
    const fixtureIds = conditionGroupToFixtures.get(toId(t?.mysekaiCharacterTalkConditionGroupId));
    const arc = toId(t?.characterArchiveMysekaiCharacterTalkGroupId);
    // ★ 会話IDが無い行は同一性を判定できない。混ぜると署名から抜け落ちて
    //   別物どうしが一致してしまうので、リンクの対象にしない。
    if (!fixtureIds || fixtureIds.length === 0 || arc == null) continue;
    const charas = groupToCharas.get(toId(t?.mysekaiGameCharacterUnitGroupId)) ?? new Set();
    if (charas.size === 0) continue;
    const party = sortedIds(charas).join(",");
    for (const fid of fixtureIds) {
      const k = `${fid}|${party}`;
      if (!arcs.has(k)) arcs.set(k, new Set());
      arcs.get(k).add(arc);
    }
  }
  /**
   * 会話集合が同じものを寄せる。
   * ★ 署名に**顔ぶれも含める**。会話集合だけで束ねると、
   *   「顔ぶれAの家具1」と「顔ぶれBの家具2」がたまたま同じ会話集合になったとき、
   *   先頭メンバーの顔ぶれを全員に代表させてしまい、
   *   **存在しない顔ぶれへリンクを張る**。現行データでは起きていないが、
   *   マスタが更新されれば無言で壊れる。仮定ではなく構造で防ぐ。
   */
  const bySig = new Map();
  for (const [k, set] of arcs) {
    const party = k.split("|")[1];
    const sig = `${party}|${[...set].sort((a, b) => a - b).join(",")}`;
    if (!bySig.has(sig)) bySig.set(sig, []);
    bySig.get(sig).push(k);
  }
  const links = [];
  for (const members of bySig.values()) {
    if (members.length < 2) continue;
    const party = members[0].split("|")[1];
    const fixtures = [...new Set(members.map((m) => Number(m.split("|")[0])))].sort((a, b) => a - b);
    // 同じ家具の中で顔ぶれが違うだけのものは連動対象ではない。
    if (fixtures.length < 2) continue;
    links.push({ p: party.split(",").map(Number), f: fixtures });
  }
  // 並びを固定して差分を読めるようにする。
  links.sort((a, b) => a.f[0] - b.f[0] || a.p.length - b.p.length || a.p[0] - b.p[0]);
  return links;
}

export function derive(src, now) {
  const unitToChara = buildUnitToChara(src.gameCharacterUnits);
  const charaColor = buildCharaColor(src.gameCharacterUnits);
  const groupToCharas = buildGroupToCharas(src.mysekaiGameCharacterUnitGroups, unitToChara);
  const conditionGroupToFixtures = buildConditionGroupToFixtures(
    src.mysekaiCharacterTalkConditions,
    src.mysekaiCharacterTalkConditionGroups
  );
  const talkByFixture = collectTalks(
    src.mysekaiCharacterTalks,
    groupToCharas,
    conditionGroupToFixtures
  );
  const { byFixture: commonByFixture, multiUnit } = collectCommons(
    src.mysekaiCharacterTalkFixtureCommons,
    src.mysekaiCharacterTalkFixtureCommonMysekaiFixtureGroups,
    unitToChara
  );
  const blueprintByFixture = buildBlueprints(src.mysekaiBlueprints);
  const talkLinks = collectTalkLinks(
    src.mysekaiCharacterTalks,
    groupToCharas,
    conditionGroupToFixtures
  );
  const actionByFixture = collectActions(
    src.mysekaiCharacterTalkNoTalkMysekaiFixtureActions,
    unitToChara
  );

  // 反応に登場するキャラだけを載せる（フィルタの選択肢になるので、出てこない人を並べない）。
  // ★ normal（無関心）は数えない。出力にも持たないので、選択肢の根拠にもしない。
  const usedCharas = new Set();
  for (const { perChara } of talkByFixture.values()) {
    for (const c of perChara.keys()) usedCharas.add(c);
  }
  for (const { like } of commonByFixture.values()) {
    for (const c of like) usedCharas.add(c);
  }
  for (const set of actionByFixture.values()) {
    for (const c of set) usedCharas.add(c);
  }

  const characters = [];
  for (const c of src.gameCharacters ?? []) {
    const id = toId(c?.id);
    if (id == null || !usedCharas.has(id)) continue;
    const name = fullName(c);
    // ★ 所属ユニットは gameCharacters の unit を使う（gameCharacterUnits ではない）。
    //   あちらは「そのキャラが出演しうるユニット」の一覧で、ミクは6つ持つ。
    //   選択肢をユニットで束ねたいので、ここでは本籍にあたる1つを取る。
    if (!name) continue;
    characters.push({
      id,
      name,
      unit: typeof c.unit === "string" ? c.unit : "",
      // 顔ぶれを名前で並べるとすぐ溢れるので、色と1文字で示す。
      // ★ メンバーカラーはキャラごとに1つで、所属ユニットでは変わらない（実測確認）。
      color: charaColor.get(id) ?? "",
      // givenName の1文字目。26人で重複しないことを確認済み。
      initial: typeof c.givenName === "string" && c.givenName ? c.givenName[0] : name[0],
    });
  }
  characters.sort((a, b) => a.id - b.id);

  // 設置場所・向き・種別は語彙が固定なので、文字列を毎行持たずに辞書の添字で持つ。
  // 1518行 × 3項目ぶんの文字列が消える（実測で 70KB → 20KB 弱）。
  const siteVocab = [];
  const layoutVocab = [];
  const typeVocab = [];
  const intern = (vocab, value) => {
    if (typeof value !== "string" || !value) return undefined;
    let i = vocab.indexOf(value);
    if (i < 0) i = vocab.push(value) - 1;
    return i;
  };

  const fixtures = [];
  for (const f of src.mysekaiFixtures ?? []) {
    const id = toId(f?.id);
    if (id == null || typeof f.name !== "string" || !f.name) continue;

    const talk = talkByFixture.get(id);
    const common = commonByFixture.get(id);
    const bp = blueprintByFixture.get(id);
    const size = f.gridSize ?? {};

    // ★ 空の項目は**キーごと落とす**（JSON.stringify は undefined を出力しない）。
    //   反応を持たない家具が1,062件あり、そこに空配列と 0 を並べると 1518行ぶんの
    //   無駄が乗る。読む側は「無ければ既定値」で扱うこと（types.ts の normalize が担当）。
    const entry = {
      id,
      name: f.name,
      // 読みは名前検索の補助。名前と同じなら持たない。
      pr: typeof f.pronunciation === "string" && f.pronunciation !== f.name ? f.pronunciation : undefined,
      ty: intern(typeVocab, f.mysekaiFixtureType),
      mg: toId(f.mysekaiFixtureMainGenreId) ?? undefined,
      sg: toId(f.mysekaiFixtureSubGenreId) ?? undefined,
      // 幅・奥行き・高さ。キー名を3つ持つより配列の方が軽い。
      sz: [toId(size.width) ?? 0, toId(size.depth) ?? 0, toId(size.height) ?? 0],
      st: intern(siteVocab, f.mysekaiSettableSiteType),
      ly: intern(layoutVocab, f.mysekaiSettableLayoutType),
      co: toId(f.firstPutCost) ?? undefined,
      /**
       * ゲーム内（キャラクターランクの家具一覧）の並び順。
       * ★ 名前順やジャンル順では**ゲーム画面と突き合わせられない**。
       *   実機の並びと同じ順で出せると、回収の消し込みがそのまま照合になる。
       *   咲希の実例（きらめく流星のチェスト→ベッド→テーブル→ラグ→レコードプレーヤー
       *   →蓄音機→ナチュラルなチェスト）が seq の昇順と完全に一致することを確認済み。
       */
      sq: toId(f.seq) ?? undefined,
      /**
       * サムネイル画像のファイル名（拡張子なし）。
       * ★ 配信元のパスは家具種別で2系統に分かれる（sekai-viewer の mysekaiFixtureUtils.ts が正本）:
       *     通常          … mysekai/thumbnail/fixture/{ab}_1.webp
       *     surface_appearance … mysekai/thumbnail/surface_appearance/{ab}/tex_{ab}_{layout}_1.png
       *   画像は取得スクリプトが落として自前配信するので、画面はこの名前だけ見ればよい。
       */
      im: thumbName(f),
      // 設計図が無い家具（イベント配布の固定設置物など）は落とす。false（模写不可）とは別物。
      sk: bp ? Boolean(bp.isEnableSketch) : undefined,
      ac: f.isGameCharacterAction ? 1 : undefined,
      // その家具を使うキャラ（会話を伴わないアクション）。会話つきのぶんは tc 側に出る。
      aa: actionByFixture.has(id) ? sortedIds(actionByFixture.get(id)) : undefined,
      tc: talk && talk.perChara.size ? sortedIds(new Set(talk.perChara.keys())) : undefined,
      // tc と同じ並びで、そのキャラが登場する会話の本数。
      tk:
        talk && talk.perChara.size
          ? sortedIds(new Set(talk.perChara.keys())).map((c) => talk.perChara.get(c).total)
          : undefined,
      // 同じ並びで、そのうち**ひとりで喋る**会話の本数。
      // これが 0 なら、その子ひとりを訪ねても何も起きない（誰かと一緒に居る必要がある）。
      ts:
        talk && talk.perChara.size
          ? sortedIds(new Set(talk.perChara.keys())).map((c) => talk.perChara.get(c).solo)
          : undefined,
      tn: talk && talk.count ? talk.count : undefined,
      /** その家具で会話する最大人数（2以上なら複数人で集まる会話がある）。 */
      tp: talk && talk.maxParty > 1 ? talk.maxParty : undefined,
      /**
       * 会話が発生する顔ぶれの組み合わせ（キャラIDの配列の配列）。
       * 人数の少ない順・ID順に並べる（画面がソロから見せられるように）。
       */
      pt:
        talk && talk.parties.size
          ? [...talk.parties]
              .map((s) => s.split(",").map(Number))
              .sort((a, b) => a.length - b.length || a[0] - b[0])
          : undefined,
      lc: common && common.like.size ? sortedIds(common.like) : undefined,
      /**
       * ★ normal（無関心）は**出力しない**。
       *   当初は好みと一緒に持っていたが、キャラ絞り込みに混ぜたところ
       *   26人の結果集合がほぼ同一になった（実測 Jaccard 0.957・上位10件が全員一致）。
       *   normal は「特に好きでも嫌いでもない」という印で関心の証拠ではないため、
       *   一覧に出す価値が無いわりに絞り込みを壊す。持たないのが正しい。
       */
    };
    // undefined を入れただけではキーが残る（JSON には出ないが、オブジェクトには存在する）。
    // 読む側が Object.keys で数えたときに実態とずれるので、ここで消しておく。
    for (const k of Object.keys(entry)) {
      if (entry[k] === undefined) delete entry[k];
    }
    fixtures.push(entry);
  }

  // 家具が1件も属さないジャンルは選択肢に出しても必ず0件になるので落とす
  // （マスタは「バーチャル・シンガー」等のユニット名を含むが、家具は誰も参照していない）。
  const usedMainGenres = new Set(fixtures.map((f) => f.mg).filter((v) => v != null));
  const mainGenres = genreList(src.mysekaiFixtureMainGenres).filter((g) =>
    usedMainGenres.has(g.id)
  );

  return {
    generatedAt: new Date(now).toISOString(),
    characters,
    genres: { main: mainGenres },
    vocab: { site: siteVocab, layout: layoutVocab, type: typeVocab },
    /**
     * 好みが複数ユニットぶんの定義から合成されたキャラ（charaId → 元になった定義の数）。
     * 画面はこれを見て「セカイによって好みが違う」と注記する。実データではミクだけ。
     */
    multiUnitLikes: Object.fromEntries(multiUnit),
    /** AND 条件を OR として展開している件数（0 でないなら結合の見直しが要る）。 */
    multiFixtureConditionGroups: countMultiFixtureGroups(conditionGroupToFixtures),
    /**
     * 中身が同じ会話を持つ (顔ぶれ × 家具) の組。片方を見たら他も見たことになる。
     * `{ p: [キャラID...], f: [家具ID...] }` の配列。
     */
    talkLinks,
    fixtures,
  };
}

/**
 * 画像がまだ配信されていない家具を外す（公開前の家具を出さない関所）。
 *
 * ★ 家具の表には公開日が無いので、画像（アセット）の配信を公開の目安にする。
 *   以前はこの判定をテスト（fixtures.real.test.ts の「参照している画像がすべて存在する」）に任せていて、
 *   公開前の家具が 1 つあるだけで更新全体が止まり、毎日失敗が飛んだ
 *   （2026-10-31 の 26 件、2026-11-06〜 の彰人の誕生日 5 件。止まっているあいだは他の家具の更新も入らない）。
 *   画像が配信されれば、次の回で自然に入る。テストは最後の確かめとして残す。
 *
 * 外した家具を指す talkLinks と、家具が無くなったジャンルも外す（存在しないものを指さない）。
 * @param {ReturnType<typeof derive>} out
 * @param {(im: string) => boolean} hasThumb 保存名の画像が手元にあるか
 */
export function withoutUnreleased(out, hasThumb) {
  return withoutFixtures(out, (f) => !f.im || hasThumb(f.im));
}

/**
 * keep が false の家具を外す。外した家具を指す talkLinks と、家具が無くなったジャンルも外す。
 * @param {ReturnType<typeof derive>} out
 * @param {(f: ReturnType<typeof derive>["fixtures"][number]) => boolean} keep
 */
export function withoutFixtures(out, keep) {
  const fixtures = out.fixtures.filter(keep);
  if (fixtures.length === out.fixtures.length) return { out, dropped: [] };
  const kept = new Set(fixtures.map((f) => f.id));
  const dropped = out.fixtures.filter((f) => !kept.has(f.id));
  const talkLinks = out.talkLinks
    .map((l) => ({ ...l, f: l.f.filter((id) => kept.has(id)) }))
    .filter((l) => l.f.length >= 2);
  const usedMainGenres = new Set(fixtures.map((f) => f.mg).filter((v) => v != null));
  const genres = { ...out.genres, main: out.genres.main.filter((g) => usedMainGenres.has(g.id)) };
  return { out: { ...out, genres, talkLinks, fixtures }, dropped };
}

/**
 * まだ出さない誕生日の家具（家具ID → つながるパーティーの開始のうち最も早いもの。分からなければ NaN）。
 *
 * ★ 家具の表に日付は無いが、誕生日の家具は birthdayPartyMysekaiFixtures で誕生日パーティー（birthdayParties）に
 *   つながり、パーティーは startAt を持つ。マスタと画像はゲーム内の開始より先に載ることがあり、画像の関所だけだと
 *   画像が先に配信された回に出てしまう（2026-12-07 の監査 A-C2。雫・彰人の誕生日の家具は、たまたま開始の後に載った）。
 * ★ つながるパーティーのどれか 1 つでも始まっていれば出す（翌年の再配布で 2 回につながっても、1 回目の後は出してよい）。
 * ★ パーティーの行が無い・startAt が数でない回につながる家具も止める（出してから引っ込めるより安全）。
 * @param {{ birthdayParties?: unknown, birthdayPartyMysekaiFixtures?: unknown }} src
 * @param {number} now
 * @returns {Map<number, number>}
 */
export function birthdayHolds(src, now) {
  const startOf = new Map();
  for (const p of Array.isArray(src.birthdayParties) ? src.birthdayParties : []) {
    const id = toId(p?.id);
    if (id != null) startOf.set(id, typeof p.startAt === "number" && Number.isFinite(p.startAt) ? p.startAt : NaN);
  }
  const released = new Set();
  const pending = new Map();
  for (const l of Array.isArray(src.birthdayPartyMysekaiFixtures) ? src.birthdayPartyMysekaiFixtures : []) {
    const fixture = toId(l?.mysekaiFixtureId);
    const party = toId(l?.birthdayPartyId);
    if (fixture == null || party == null) continue;
    const at = startOf.get(party) ?? NaN;
    if (at <= now) {
      released.add(fixture);
    } else {
      const prev = pending.get(fixture);
      pending.set(fixture, prev == null || Number.isNaN(prev) ? at : Number.isNaN(at) ? prev : Math.min(prev, at));
    }
  }
  for (const id of released) pending.delete(id);
  return pending;
}

/**
 * 中身が前回の書き出しと同じなら、前回の generatedAt を保つ（ファイルを 1 バイトも変えない）。
 * ★ 生成時刻だけが違う回を書くと、毎日中身の同じコミットと本番へのデプロイが出ていた（2026-11-01 から 34 回）。
 *   書き出しは JSON.stringify(out) そのままなので、generatedAt を前の値に差し替えて文字列で比べる。
 * @template {{ generatedAt: string }} T
 * @param {T} out
 * @param {string | null} prevText 前回の fixtures.json の中身（無ければ null）
 * @returns {T}
 */
export function keepGeneratedAtIfSame(out, prevText) {
  if (typeof prevText !== "string") return out;
  let prev;
  try {
    prev = JSON.parse(prevText);
  } catch {
    return out;
  }
  if (typeof prev?.generatedAt !== "string") return out;
  const same = { ...out, generatedAt: prev.generatedAt };
  return JSON.stringify(same) === prevText ? same : out;
}

/**
 * 出力の要約。件数が想定から大きくずれた回に気づくためのもの。
 *
 * ★ 未公開データの検算（deriveCardData.mjs の auditLeaks）はこの表では書けないので、
 *   代わりにこれをログへ出す。新家具が一度に大量に増えた回は、実装前のマスタが
 *   先行して入った可能性があるので目視で確かめる。
 */
export function summarize(out) {
  const hasLike = (f) => Boolean(f.lc?.length);
  const reactive = out.fixtures.filter((f) => f.tn || f.ac || hasLike(f));
  return {
    fixtures: out.fixtures.length,
    characters: out.characters.length,
    withTalk: out.fixtures.filter((f) => f.tn).length,
    withAction: out.fixtures.filter((f) => f.ac).length,
    withActionActors: out.fixtures.filter((f) => f.aa?.length).length,
    withCommon: out.fixtures.filter(hasLike).length,
    reactive: reactive.length,
    talks: out.fixtures.reduce((a, f) => a + (f.tn ?? 0), 0),
    sketchable: out.fixtures.filter((f) => f.sk === true).length,
  };
}
