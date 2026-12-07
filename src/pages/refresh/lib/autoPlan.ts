/**
 * 休憩中のオートライブ。**「Ptを稼ぎながら休む」を計画に載せるための層。**
 *
 * ── なぜ休憩に足せるか ────────────────────────────────────────
 * リフレッシュゲージが増えるのは 手動のライブ・マイセカイ採取 などで、
 * **オートライブとチャレンジライブは増えない**（公式文言。ゲージ100%でも
 * イベントPは入る）。だから休憩ブロックでオートを回しても、休憩としての
 * 価値＝ゲージの減少は一切損なわれない。減少はそのまま30分ごとに進む。
 *
 * ── 何で止まるか（3つとも別の手が要る）─────────────────────────
 *   休憩の尺   … 回数×周期が休憩時間を超える     → 休憩を延ばす／短い曲にする
 *   回数上限   … 1日10回（PRECIOUS で99回）      → **どうやっても増えない**
 *               上限に当たったオートはその場で止まり、4:00 を過ぎても再開しない
 *   4:00 の罠  … 実行中に4:00をまたぐと翌日ぶんを先に食う（前日の余りは消える）
 *
 * 上限とリセット時刻の正本は src/pages/ranking/lib/lbRun.ts（PASS_LIMITS）。
 * ここは「時計の上でどの日に何回入るか」だけを担当する。
 */

/** オート回数がリセットされる時刻（その日の分）。毎日 4:00。 */
export const GAME_DAY_RESET_MIN = 4 * 60;

/** 1日の分。 */
const DAY_MIN = 1440;

/** 暴走防止（0秒周期などで無限ループにしない）。 */
const HARD_LIMIT = 1000;

/**
 * 絶対分（プラン開始時刻＋経過分）が属する「ゲーム日」の通し番号。
 * 境界は 4:00 なので、深夜1時は前日の扱いになる。
 */
export function gameDayIndex(absMinutes: number): number {
  return Math.floor((absMinutes - GAME_DAY_RESET_MIN) / DAY_MIN);
}

/** 窓（分）に収まるオートの回数。**回しきれない最後の1回は数えない。** */
export function playsFittingIn(windowMinutes: number, cycleSec: number): number {
  if (!(cycleSec > 0) || !(windowMinutes > 0)) return 0;
  return Math.min(HARD_LIMIT, Math.floor((windowMinutes * 60) / cycleSec));
}

/** 1ブロックぶんのオート設定。 */
export interface AutoBlock {
  /** result.points のインデックス（どの休憩か） */
  index: number;
  /** プラン開始からの相対分 */
  startMinute: number;
  /** 休憩の長さ（分） */
  restMinutes: number;
  /** 回したい回数。null なら「休憩の尺いっぱいまで」 */
  requested: number | null;
}

export interface AutoRuntime {
  /** 1周期の秒（曲長＋オート用オーバーヘッド） */
  cycleSec: number;
  /** 1回あたりの獲得Pt */
  ptPerPlay: number;
  /** 1回あたりの焚き数（ライボ消費） */
  taki: number;
  /** 1日の回数上限（パス種別で決まる） */
  dailyCap: number;
  /** プラン開始時点のゲーム日に、すでに消化している回数 */
  usedToday: number;
  /** プラン開始時刻（その日の分）。null なら時計が無い＝日をまたぐ判定ができない */
  startMinuteOfDay: number | null;
}

export interface AutoBlockResult {
  index: number;
  /** 実際に回せる回数 */
  plays: number;
  /** 休憩の尺に入りきらず落とした回数 */
  droppedByTime: number;
  /**
   * 回数上限に当たって落とした回数。上限に当たった回から休憩の終わりまで全部
   * （オートはそこで止まり、4:00 を過ぎても再開しない）。
   */
  droppedByCap: number;
  /**
   * この休憩（休憩の尺で切った回の並び）が 4:00 をまたぐか。上限で途中で止まっても
   * 休憩の尺で判定する（droppedByCap > 0 と合わせれば「4:00 以降にかけ直せる」が分かる）。
   */
  crossesReset: boolean;
  /** そのうち翌日ぶんのクォータを食う回数（★4:00の罠） */
  playsOnNextDay: number;
  /**
   * 上限で止まった後、同じ休憩の 4:00 以降にオートをかけ直せば回せる回数。
   * 休憩の尺で 4:00 以降に入る回数を、**全部の休憩を割り付けた後の**その日の残り回数で頭打ちにした値
   * （＝かけ直して増える純増。後ろの休憩が同じ日に使う回数は引いてある）。止まっていなければ 0。
   * ★ 案内のための見込みで、plays・byDay・合計には入れない（かけ直すかは利用者が決める）。
   */
  resumableAfterReset: number;
  points: number;
  /** 消費するライブボーナス */
  lb: number;
}

export interface AutoPlanResult {
  blocks: AutoBlockResult[];
  /** ゲーム日ごとの回数（通し番号→回数）。上限との突き合わせ表示に使う。 */
  byDay: { day: number; plays: number; cap: number }[];
  totalPlays: number;
  totalPoints: number;
  totalLb: number;
  /** ブロックのインデックス→結果。UI から引くため。 */
  byIndex: Map<number, AutoBlockResult>;
}

/**
 * 休憩ブロック群にオートを割り付ける。
 *
 * ★ **1回ずつ時計を進めて数える。** 「回数 ÷ 上限」で丸めると、4:00 をまたぐ
 *   ブロックで何回目から翌日ぶんになるのかが出せない。実機の挙動（またいだ時点で
 *   翌日のクォータを食い始め、前日の余りは消える）を再現するには1回ずつ見るしかない。
 */
export function planAuto(blocks: readonly AutoBlock[], rt: AutoRuntime): AutoPlanResult {
  const quota = new Map<number, number>();
  const used = new Map<number, number>();
  const results: AutoBlockResult[] = [];
  /** 上限で止まった休憩ごとの「4:00 以降に残る枠の数」と「その日」。純増は全部を割り付けた後に決める。 */
  const resumeSlots = new Map<number, { slots: number; day: number }>();

  const startDay =
    rt.startMinuteOfDay == null ? 0 : gameDayIndex(rt.startMinuteOfDay);

  /** その日の残り回数。初日だけ「すでに消化した回数」を引く。 */
  const remainingOf = (day: number): number => {
    if (!quota.has(day)) {
      const base = Math.max(0, rt.dailyCap);
      quota.set(day, day === startDay ? Math.max(0, base - Math.max(0, rt.usedToday)) : base);
    }
    return quota.get(day) ?? 0;
  };

  for (const b of blocks) {
    const fit = playsFittingIn(b.restMinutes, rt.cycleSec);
    const want = b.requested == null ? fit : Math.max(0, Math.min(HARD_LIMIT, b.requested));
    const afterTime = Math.min(want, fit);
    const droppedByTime = want - afterTime;

    let plays = 0;
    let droppedByCap = 0;
    let playsOnNextDay = 0;

    // その回の開始時刻のゲーム日。時計が無いときは全部同じ日として数える。
    const dayOfPlay = (i: number): number =>
      rt.startMinuteOfDay == null
        ? startDay
        : gameDayIndex(rt.startMinuteOfDay + b.startMinute + (i * rt.cycleSec) / 60);
    const blockDay = startDayOfBlock(rt, b);
    // 休憩そのものが 4:00 をまたぐか（上限で途中で止まっても、休憩の尺で見て判定する）。
    // ★ 「上限で止まったが、4:00 以降にかけ直せば回せる」を後で案内するための材料。
    const crossesReset = afterTime > 0 && dayOfPlay(afterTime - 1) !== blockDay;
    /** stopAt 回目（day の日）で止まったとき、同じ休憩の次の 4:00 以降に残る枠の数とその日。 */
    const slotsAfterReset = (stopAt: number, day: number): { slots: number; day: number } | null => {
      for (let j = stopAt; j < afterTime; j++) {
        const next = dayOfPlay(j);
        if (next > day) return { slots: afterTime - j, day: next };
      }
      return null;
    };

    for (let i = 0; i < afterTime; i++) {
      const day = dayOfPlay(i);
      const remaining = remainingOf(day);
      if (remaining <= 0) {
        // ★ 回数の上限に当たったら、オートはそこで止まる（spec §4、2026-08-12 Nori 実機確認）。
        //   止まったオートは 4:00 を過ぎても勝手に再開しないので、この休憩の残りは全部落とす。
        //   以前は continue で次の回を見ていたため、4:00 以降に翌日ぶんを数え直して
        //   回数と Pt を水増ししていた（外部の監査 D-C4、2026-12-07）。
        droppedByCap += afterTime - i;
        const resume = slotsAfterReset(i, day);
        if (resume) resumeSlots.set(results.length, resume);
        break;
      }
      quota.set(day, remaining - 1);
      used.set(day, (used.get(day) ?? 0) + 1);
      plays += 1;
      if (day > blockDay) playsOnNextDay += 1;
    }

    results.push({
      index: b.index,
      plays,
      droppedByTime,
      droppedByCap,
      crossesReset,
      playsOnNextDay,
      resumableAfterReset: 0,
      points: Math.round(plays * Math.max(0, rt.ptPerPlay)),
      lb: plays * Math.max(0, rt.taki),
    });
  }

  const byDay = [...used.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, plays]) => ({
      day,
      plays,
      cap: day === startDay ? Math.max(0, rt.dailyCap - Math.max(0, rt.usedToday)) : rt.dailyCap,
    }));

  // かけ直しの見込みは、後ろの休憩が同じ日に使う回数を引いた残りで頭打ちにする（純増にする）。
  const blocksOut = results.map((r, k) => {
    const resume = resumeSlots.get(k);
    return resume
      ? { ...r, resumableAfterReset: Math.min(resume.slots, remainingOf(resume.day)) }
      : r;
  });

  return {
    blocks: blocksOut,
    byDay,
    totalPlays: blocksOut.reduce((s, r) => s + r.plays, 0),
    totalPoints: blocksOut.reduce((s, r) => s + r.points, 0),
    totalLb: blocksOut.reduce((s, r) => s + r.lb, 0),
    byIndex: new Map(blocksOut.map((r) => [r.index, r])),
  };
}

/** そのブロックが始まる時点のゲーム日。 */
function startDayOfBlock(rt: AutoRuntime, b: AutoBlock): number {
  if (rt.startMinuteOfDay == null) return 0;
  return gameDayIndex(rt.startMinuteOfDay + b.startMinute);
}
