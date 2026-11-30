/**
 * マスタDB → 編成ビルダー用の派生データ。**ビルド時にだけ動く。**
 *
 * ══ 不可侵の制約 ═══════════════════════════════════════════════
 * **公式が公開していない情報を出力に一切残さない。**
 *
 * マスタDB は解禁前のカード・イベントを含む（実測: 2026-08-01 時点で解禁5日前の
 * カードが1枚入っていた）。素通しすると、このサイトが情報解禁前の内容を
 * 世に出すことになる。
 *
 * 守り方は3つ:
 *   1. **実行時に隠すのではなく、ここで落とす。** 配信した JSON は誰でも開けるので
 *      「持っているが UI で出さない」は遮断にならない。出力に存在させない
 *   2. **早く出るくらいなら遅れる方を選ぶ。** ビルド時刻で切り、先読みの猶予を
 *      一切入れない（「あと1時間で解禁だから」は禁止）。遅れはビルド頻度で詰める
 *      （Worker が 0:05・12:05・15:05・20:05・21:05 に取り込みを起動する。workers/border/src/dispatch.ts）。
 *      イベントだけは「ゲームで表示が始まる時刻」で切る（eventPublishAt。2026-11-30 Nori 決定）
 *   3. **存在を示唆する経路も塞ぐ。** カード本体を消しても、ボーナス表に
 *      cardId が残っていれば「まだ見ぬカードがある」と分かる。未公開エンティティを
 *      参照する行は、参照元のテーブルからも消す
 * ═══════════════════════════════════════════════════════════════
 */

/** 公開日を持つ項目。どれか1つでも未来なら未公開として扱う（イベントは startAt の代わりに eventPublishAt を見る。isEventPublished）。 */
const RELEASE_FIELDS = ["releaseAt", "startAt", "publishedAt", "archivePublishedAt"];

/**
 * この時点で公開済みか。
 *
 * ★ 日付を持たないものは「公開済み」とみなす。マスタDB には日付欄の無い
 *   古い項目があり、ここで捨てると既存の内容まで消えるため。
 *   逆に言うと、未公開判定は**日付欄がある項目にしか効かない**ので、
 *   新しいテーブルを足すときは日付欄の有無を必ず確かめること。
 */
export function isPublished(row, nowMs) {
  for (const f of RELEASE_FIELDS) {
    const v = row?.[f];
    if (typeof v === "number" && v > nowMs) return false;
  }
  return true;
}

/** 公開済みだけを残す。 */
export function published(rows, nowMs) {
  return (rows ?? []).filter((r) => isPublished(r, nowMs));
}

/**
 * イベントの表示の開始から開始（startAt）までの差の上限。これより前から表示が始まる回は startAt で切る。
 *
 * 上流の events.json（2026-11-30 時点で開始済みの全227件）の startAt − 表示の開始は、
 * 0時間 61件・3時間 146件・5時間 1件・8時間 17件と、77時間 1件・125時間 1件。
 * 0〜8時間は「開始日の 12:00（ガチャの開始）か開始と同時に表示が始まる」形で、
 * 77・125時間はどちらも周年のワールドリンクで、何日も前から表示が始まっている（ゲームの画面では確かめていない）。
 * 12時間はその間の切れ目で、21:00 開始の回が 12:00 表示で来ても（9時間）通る。
 */
export const MAX_DISPLAY_LEAD_MS = 12 * 60 * 60 * 1000;

/**
 * イベントを公開してよい時刻。**ゲームでイベントの表示が始まる時刻**（eventOnlyComponentDisplayStartAt）。
 *
 * 2026-11-30 Nori 決定: ゲームでは、ガチャが開く 12:00 の時点でイベントの編成画面に
 * ボーナスキャラ・ボーナスタイプ・特定メンバーの加算が出ている（開始の 15:00 より前。Nori がゲームの画面で確認）。
 * ゲームが見せているものは公式が公開した情報なので、開始（startAt）まで待たない。
 *
 * ★ 次のときは startAt に戻す（遅れる方に倒す）:
 *   表示の欄が無い・有限の数値でない／startAt より後／startAt より MAX_DISPLAY_LEAD_MS を超えて前。
 * ★ イベントの表だけに使う。カード（releaseAt）・その他の表は isPublished のまま。
 */
export function eventPublishAt(e) {
  const start = e?.startAt;
  const display = e?.eventOnlyComponentDisplayStartAt;
  if (typeof start !== "number" || !Number.isFinite(start)) return start;
  if (typeof display !== "number" || !Number.isFinite(display)) return start;
  if (display > start || start - display > MAX_DISPLAY_LEAD_MS) return start;
  return display;
}

/** イベントがこの時点で公開済みか。startAt の代わりに eventPublishAt を見る（ほかの日付欄は isPublished と同じ）。 */
export function isEventPublished(e, nowMs) {
  return isPublished({ ...e, startAt: eventPublishAt(e) }, nowMs);
}

/**
 * 出してよいカードとイベントの id。**生のマスタから規則で作る**（最終検算 auditLeaks に渡す）。
 * 出力から作ると「出力に入っているものは出してよい」になり、検算が絞り込みの誤りを見逃す。
 */
export function publishedIds(src, nowMs) {
  return {
    cardIds: new Set(published(src.cards, nowMs).map((c) => c.id)),
    eventIds: new Set((src.events ?? []).filter((e) => isEventPublished(e, nowMs)).map((e) => e.id)),
  };
}

/**
 * 未公開エンティティを参照している行を落とす。
 *
 * カード本体を消しても、イベントボーナス表に cardId が残っていれば
 * 「解禁前のカードが存在する」ことも「それがボーナス対象である」ことも漏れる。
 */
export function withoutDangling(rows, refField, allowedIds) {
  return (rows ?? []).filter((r) => allowedIds.has(r[refField]));
}

/**
 * カードを編成ビルダーに要る項目だけへ削る。
 *
 * 生の cards.json は 34MB（1411枚 × 60レベル × 3パラメータ ＝ 21万行の展開）。
 * 端末で毎回これを JSON.parse させるのは無理があるので、レベルごとの数値を
 * 素の配列へ潰す。実測 34MB → brotli 62KB / parse 1ms。
 */
export function slimCard(c) {
  const byType = {};
  for (const p of c.cardParameters ?? []) {
    (byType[p.cardParameterType] ??= [])[p.cardLevel] = p.power;
  }
  // 添字をレベルに合わせる（0 番目は使わない）。欠けは 0 で埋めて長さを揃える。
  const levels = (arr) => {
    const a = arr ?? [];
    const max = a.length ? a.length - 1 : 0;
    return Array.from({ length: max }, (_, i) => a[i + 1] ?? 0);
  };
  return {
    id: c.id,
    ch: c.characterId,
    rarity: String(c.cardRarityType ?? "").replace("rarity_", ""),
    attr: c.attr,
    // "none" は全体の大半なので落とす（ユニット限定カードだけが値を持つ）。
    supportUnit: c.supportUnit && c.supportUnit !== "none" ? c.supportUnit : undefined,
    skillId: c.skillId,
    /**
     * 特訓後スキル（ブルームフェス限定カードだけが持つ）。特訓済みのカードは、表示を
     * 特訓前／特訓後で切り替えると使うスキルも切り替わる。無いカードには欄ごと付けない。
     */
    ...(c.specialTrainingSkillId != null ? { stSkillId: c.specialTrainingSkillId } : {}),
    name: c.prefix,
    asset: c.assetbundleName,
    /** 特訓による固定加算（param1/2/3）。 */
    trained: [
      c.specialTrainingPower1BonusFixed ?? 0,
      c.specialTrainingPower2BonusFixed ?? 0,
      c.specialTrainingPower3BonusFixed ?? 0,
    ],
    /** レベル1..max の power（param1/2/3）。 */
    power: [levels(byType.param1), levels(byType.param2), levels(byType.param3)],
  };
}

/**
 * 出力に残したカード（slimCard 済み）が指しているスキルの id。特訓前（skillId）と
 * 特訓後（stSkillId）の両方を数える。
 *
 * ★★ 必ず**公開済みとして残ったカード**を渡すこと。生のマスタ（src.cards）から数えると、
 *   未公開カード専用のスキルが素通しになる。スキル表の絞り込みと最終検算（auditLeaks）は
 *   どちらもこの関数を通す（片方だけ直すと、検算が絞り込みの穴を見逃す）。
 */
export function usedSkillIds(slimCards) {
  const ids = new Set();
  for (const c of slimCards ?? []) {
    if (c.skillId != null) ids.add(c.skillId);
    if (c.stSkillId != null) ids.add(c.stSkillId);
  }
  return ids;
}

/**
 * 派生データを1回で作る。**入力は生のマスタDB、出力は配信してよいものだけ。**
 *
 * @param src 各 json をそのまま渡す
 * @param nowMs ビルド時刻。これより後に解禁されるものは一切出さない
 */
/**
 * スキルを「スキルレベルごとのスコアアップ％」へ削る。
 *
 * マスタのスキルは原型が22種しかなく（2026-11 時点）、全カードがこれを共有している。
 * 効果は種類ごとに形が違うので、**画面が計算に使える形**へ揃える:
 *
 *   base[レベル-1] … 素のスコアアップ％
 *   enhance        … 編成やプレイ状況で上乗せされるぶん（種類ごとに形が違う）
 *
 * ★ 条件付きのもの（ライフ依存・GOOD を出すまで）は**上限側**を採る。
 *   ゲーム内のスキル表示も上限（「最大◯%」）で書かれていて、編成を比べる用途では
 *   そちらが基準になる。実際の平均値は叩き方で変わるので、ここでは決められない。
 *
 * ★ ライフ回復・判定強化はスコアに効かないので落とす。
 */
export function slimSkill(s) {
  const details = (type) =>
    (s.skillEffects ?? []).filter((e) => e.skillEffectType === type);

  // スコアに効く効果。条件違いで複数行あるものは、レベルごとに最大を採る。
  const scoreRows = [
    ...details("score_up"),
    ...details("score_up_condition_life"),
    ...details("score_up_keep"),
  ];
  const base = [];
  for (const e of scoreRows) {
    for (const d of e.skillEffectDetails ?? []) {
      const i = (d.level ?? 1) - 1;
      base[i] = Math.max(base[i] ?? 0, d.activateEffectValue ?? 0);
    }
  }
  if (base.length === 0) return null;

  const out = { id: s.id, base, desc: s.shortDescription ?? "" };

  // 同ユニットのメンバー数で伸びるもの（1人ごと＋全員一致でもう1回）。
  const sub = (s.skillEffects ?? []).find(
    (e) => e.skillEnhance?.skillEnhanceType === "sub_unit_score_up"
  );
  if (sub) {
    out.enhance = {
      type: "sub_unit",
      unit: sub.skillEnhance.skillEnhanceCondition?.unit,
      per: sub.skillEnhance.activateEffectValue ?? 0,
    };
  }

  // 自身と異なるユニットの種類数で伸びるもの。
  const unitCount = details("score_up_unit_count");
  if (unitCount.length > 0) {
    const rows = unitCount.map((e) => ({
      count: e.activateUnitCount ?? 0,
      value: e.skillEffectDetails?.[0]?.activateEffectValue ?? 0,
    }));
    const top = rows.reduce((a, b) => (b.count > a.count ? b : a));
    out.enhance = { type: "unit_count", maxKinds: top.count, max: top.value };
  }

  // 編成の他メンバーのスキル値を参照するもの（上限つき）。
  // ★★ **上限はスキルレベルで変わる**（実データ: SL1=60 / SL2=65 / SL3=70 / SL4=70）。★★
  //   先頭の行だけ見て1つの値にすると、SL3・SL4 で上限が10低く出る。
  //   参照の割合（50%）は全レベル同じだが、それも将来変わりうるのでレベル別に持つ。
  const ref = details("other_member_score_up_reference_rate")[0];
  if (ref) {
    const rows = [...(ref.skillEffectDetails ?? [])].sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
    out.enhance = {
      type: "reference",
      rates: rows.map((d) => d.activateEffectValue ?? 0),
      caps: rows.map((d) => d.activateEffectValue2 ?? 0),
    };
  }

  // キャラクターランクで伸びるもの（2ランクごとに+1%）。
  const cr = details("score_up_character_rank");
  if (cr.length > 0) {
    const rows = cr
      .map((e) => ({ rank: e.activateCharacterRank ?? 0, value: e.skillEffectDetails?.[0]?.activateEffectValue ?? 0 }))
      .sort((a, b) => a.rank - b.rank);
    out.enhance = { type: "character_rank", steps: rows };
  }

  return out;
}

export function derive(src, nowMs) {
  const cards = published(src.cards, nowMs);
  const cardIds = new Set(cards.map((c) => c.id));
  const slimCards = cards.map(slimCard);
  const skillIds = usedSkillIds(slimCards);

  // ★ イベントだけはゲームの表示の開始で切る（eventPublishAt）。子の行（eventCards など）は
  //   下でカードとイベントの両方が公開済みの行だけ残すので、15:00 公開のカードの行は 15:00 まで出ない。
  const events = (src.events ?? []).filter((e) => isEventPublished(e, nowMs));
  const eventIds = new Set(events.map((e) => e.id));

  /**
   * 「発揮可能総合力」の上限。**ワールドリンク第3弾（イベント202以降）で入った仕様**で、
   * 編成の総合力がこの値を超えても、超えたぶんはスコアに乗らない（実測値は全件 336,000）。
   *
   * ★ **ワールドリンクなら一律で掛かる、ではない。** 旧ワールドリンク（112〜180）には
   *   上限が無い。`eventType === "world_bloom"` で判定すると、上限の無い過去イベントまで
   *   巻き込んで計算を誤らせるので、必ずこの表を引くこと。
   */
  const powerLimits = new Map(
    (src.eventTotalPowerLimits ?? [])
      .filter((r) => Number.isFinite(r?.eventId) && Number.isFinite(r?.upperTotalPower))
      .map((r) => [r.eventId, r.upperTotalPower]),
  );

  // ★ カードとイベントの両方が公開済みの行だけ残す。片方でも未公開なら、
  //   その行の存在自体が未公開の内容を示唆する。
  const eventCards = withoutDangling(
    withoutDangling(src.eventCards, "cardId", cardIds),
    "eventId",
    eventIds
  );

  return {
    generatedAt: nowMs,
    cards: slimCards,
    /**
     * スキルの原型。カードは skillId（特訓前）と stSkillId（特訓後・ブルフェスのみ）でここを引く。
     *
     * ★★ **公開済みカードが実際に使っているスキルだけ**を出す。★★
     *   この表は日付欄を持たないので未公開判定が効かない。素通しすると、
     *   未公開カード専用の新スキルの説明文（「◯◯を1人編成する毎に…」など）が
     *   カード本体より先に世に出る。参照されていないものは落とす。
     * ★ 特訓後スキルも数える。数えないと、公開済みブルフェスの特訓後の面（skill 22）が
     *   丸ごと消える（2026-11 まで実際に消えていた）。
     */
    skills: (src.skills ?? [])
      .filter((s) => skillIds.has(s.id))
      .map(slimSkill)
      .filter(Boolean),
    /**
     * ワールドリンクの「編成に属性が何種類あるか」ボーナス。
     *
     * ★★ これは**イベント個別ではなく全ワールドリンク共通**の表で、eventId を持たない。★★
     *   総合力上限（eventTotalPowerLimits）とは別物なので、同じ扱いにしないこと。
     *   実データは 1〜2種類=0% / 3種類=75% / 4種類=100% / **5種類=125%**。
     *   編成の5枚に属性が何種類あるかで決まる（サポート編成ではない）。
     */
    attributeBonuses: (src.worldBloomDifferentAttributeBonuses ?? [])
      .filter((r) => Number.isFinite(r?.attributeCount) && Number.isFinite(r?.bonusRate))
      .map((r) => ({ n: r.attributeCount, rate: r.bonusRate }))
      .sort((a, b) => a.n - b.n),
    events: events.map((e) => ({
      id: e.id,
      name: e.name,
      type: e.eventType,
      unit: e.unit,
      // ★ 本当の開始の時刻のまま出す。表示の開始〜開始のあいだは「まだ始まっていない回」が入るので、
      //   「開催中か」「既定の回か」は読む側が実行時に startAt で決める（deckInputs.defaultEventId・powerLimit.activeLimit）
      startAt: e.startAt,
      aggregateAt: e.aggregateAt,
      // 上限が無いイベントでは欄ごと落とす（「上限0」と読み違えられないように）。
      ...(powerLimits.has(e.id) ? { powerLimit: powerLimits.get(e.id) } : {}),
      // 紹介カードに載せるロゴを引くためのアセット名。画像自体は持たない（実行時に取る）。
      asset: e.assetbundleName,
    })),
    /**
     * イベント×（キャラ・ユニット）×属性 のボーナス倍率。
     *
     * ★ 行は「キャラ・ユニットだけ」「属性だけ」「両方」の3種が混在する。
     *   attr を落とすと属性ボーナスが丸ごと消えるので必ず残すこと（一度落とした）。
     */
    deckBonuses: withoutDangling(src.eventDeckBonuses, "eventId", eventIds).map((b) => ({
      eventId: b.eventId,
      unitCharacterId: b.gameCharacterUnitId,
      attr: b.cardAttr,
      rate: b.bonusRate,
    })),
    /** キャラ×ユニット → id。カードとボーナス行を突き合わせるのに要る。 */
    unitCharacters: (src.gameCharacterUnits ?? []).map((u) => ({
      id: u.id,
      ch: u.gameCharacterId,
      unit: u.unit,
    })),
    /** ピックアップ等、カード個別のボーナス（リーダー時の別枠を含む）。 */
    cardBonuses: eventCards.map((b) => ({
      eventId: b.eventId,
      cardId: b.cardId,
      rate: b.bonusRate ?? 0,
      leaderRate: b.leaderBonusRate ?? 0,
    })),
    /** レアリティ×マスターランクのボーナス。 */
    rarityBonuses: (src.eventRarityBonusRates ?? []).map((r) => ({
      rarity: String(r.cardRarityType ?? "").replace("rarity_", ""),
      masterRank: r.masterRank,
      rate: r.bonusRate,
    })),
    /** ボーナス対象人数の上限があるイベント。見落とすと計算がズレる。 */
    bonusLimits: withoutDangling(src.eventCardBonusLimits, "eventId", eventIds).map((l) => ({
      eventId: l.eventId,
      memberCountLimit: l.memberCountLimit,
    })),
    /**
     * サイドストーリーの読了による総合力の加算（前編・後編で別）。
     * ★ 実測で無視できない大きさ（4★は前編250+後編600＝1パラメータあたり850、
     *   総合力にして +2,550/枚）。入れ忘れると編成全体で1万以上ズレる。
     */
    episodes: withoutDangling(src.cardEpisodes, "cardId", cardIds).map((e) => ({
      cardId: e.cardId,
      part: e.cardEpisodePartType,
      power: [e.power1BonusFixed ?? 0, e.power2BonusFixed ?? 0, e.power3BonusFixed ?? 0],
    })),
    /** マイセカイキャンバスによる加算（1枚ごと・レアリティで額が違う）。 */
    canvasBonuses: (src.cardMysekaiCanvasBonuses ?? []).map((c) => ({
      rarity: String(c.cardRarityType ?? "").replace("rarity_", ""),
      power: [c.power1BonusFixed ?? 0, c.power2BonusFixed ?? 0, c.power3BonusFixed ?? 0],
    })),
    /** マスターランクによる総合力の固定加算。 */
    masterBonuses: (src.masterLessons ?? []).map((m) => ({
      rarity: String(m.cardRarityType ?? "").replace("rarity_", ""),
      masterRank: m.masterRank,
      power: [m.power1BonusFixed ?? 0, m.power2BonusFixed ?? 0, m.power3BonusFixed ?? 0],
    })),
    /** キャラクターランクによる総合力の倍率（プレイヤー固有の入力に使う）。 */
    characterRanks: (src.characterRanks ?? []).map((r) => ({
      ch: r.characterId,
      rank: r.characterRank,
      rate: [r.power1BonusRate ?? 0, r.power2BonusRate ?? 0, r.power3BonusRate ?? 0],
    })),
    /**
     * エリアアイテムの倍率（同上）。
     *
     * ★ 対象は「ユニット6・タイプ5・キャラ26」の37種だが、アイテムは55個ある
     *   （1対象に複数アイテム。例: ミクは5個）。`ch` を落とすとキャラ効果26種が
     *   丸ごと消えるので必ず残すこと（一度落とした）。
     */
    areaItems: (src.areaItemLevels ?? []).map((a) => ({
      itemId: a.areaItemId,
      level: a.level,
      unit: a.targetUnit,
      attr: a.targetCardAttr,
      ch: a.targetGameCharacterId,
      rate: [a.power1BonusRate ?? 0, a.power2BonusRate ?? 0, a.power3BonusRate ?? 0],
      allMatch: [
        a.power1AllMatchBonusRate ?? 0,
        a.power2AllMatchBonusRate ?? 0,
        a.power3AllMatchBonusRate ?? 0,
      ],
    })),
    /**
     * マイセカイのゲート。**率を持つのはユニットの5基だけで、VS（ピアプロ）のゲートは無い。**
     * 6周年で増えた「交わるセカイのゲート」（unit=none）はレベルの行が無いので rates が空になる。
     *
     * `rates[0]` が Lv1。率は 0.1%〜7.0%（6周年で 40→70 段）だが、マスタの値は float32 を
     * float64 で表したもの（0.1 が 0.10000000149011612）。**丸め方に効くのでそのまま持つ**
     *（自分で 0.1 と書き直すと計算結果が1ずれる）。
     *
     * ★ この2表は日付欄を持たないので未公開判定が効かない。名前とアセット名は
     *   出さない（未発表ユニットが増えたときに、そこから内容が割れるのを避ける）。
     *   ユニット名だけは計算に要るので残している。
     */
    gates: (src.mysekaiGates ?? []).map((g) => ({
      id: g.id,
      unit: g.unit,
      rates: (src.mysekaiGateLevels ?? [])
        .filter((l) => l.mysekaiGateId === g.id)
        .sort((a, b) => a.level - b.level)
        .map((l) => l.powerBonusRate ?? 0),
    })),
  };
}

/**
 * 出力に未公開の痕跡が残っていないかを最後に検算する。
 *
 * 個々のフィルタが正しくても、テーブルを1つ足したときに通し忘れる。
 * 「出してよい ID の集合」に無い ID が出力のどこかに現れたら、そこで止める。
 *
 * @param allowed 出してよい id。**publishedIds(src, nowMs) で生のマスタから作ったものを渡す**
 * @param nowMs ビルド時刻。渡すと、開始まで MAX_DISPLAY_LEAD_MS より先の回が出力にあれば止める
 *   （allowed の作り方や表示の欄の扱いを誤っても、何日も先の回は出さない網）
 * @returns 問題のある箇所（空なら安全）
 */
export function auditLeaks(out, allowed, nowMs) {
  const problems = [];
  const check = (rows, field, set, where) => {
    for (const r of rows ?? []) {
      if (r[field] != null && !set.has(r[field])) {
        problems.push(`${where}: ${field}=${r[field]} は公開済みの一覧に無い`);
      }
    }
  };
  check(out.cardBonuses, "cardId", allowed.cardIds, "cardBonuses");
  check(out.cardBonuses, "eventId", allowed.eventIds, "cardBonuses");
  check(out.deckBonuses, "eventId", allowed.eventIds, "deckBonuses");
  check(out.bonusLimits, "eventId", allowed.eventIds, "bonusLimits");
  check(out.cards, "id", allowed.cardIds, "cards");
  check(out.events, "id", allowed.eventIds, "events");
  check(out.episodes, "cardId", allowed.cardIds, "episodes");
  // ★ 表示の開始〜開始のあいだの回は出してよいが、開始まで12時間より先の回は表示の欄が何であっても出さない。
  if (typeof nowMs === "number") {
    for (const e of out.events ?? []) {
      if (typeof e.startAt === "number" && e.startAt - nowMs > MAX_DISPLAY_LEAD_MS) {
        problems.push(`events: id=${e.id} は開始まで12時間より先（表示の開始の扱いを確かめる）`);
      }
    }
  }
  // ★ スキルは日付欄を持たないので、公開済みカードが使っているもの（特訓後スキルを含む）
  //   だけであることをここで確かめる。未公開カード専用の新スキルは説明文だけで内容が漏れる。
  const used = usedSkillIds(out.cards);
  for (const s of out.skills ?? []) {
    if (!used.has(s.id)) {
      problems.push(`skills: id=${s.id} は公開済みカードが使っていない`);
    }
  }
  return problems;
}
