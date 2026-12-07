/**
 * 画面遷移演出の「段階」モデル。純関数のみ（DOM も localStorage も触らない）。
 *
 * duration の正本はここ。CSS 側には ms を1つも書かず、html の --stage-* へ
 * 流し込む（TS と CSS の二重管理をしない）。
 */

export const MOTION_SETTINGS = ["auto", "off", "subtle", "rich"] as const;
/** 設定画面でユーザーが選ぶ値。auto は「端末に合わせる」という意思表示。 */
export type MotionSetting = (typeof MOTION_SETTINGS)[number];
/** 実際に走る演出の段階。auto は解決されてこのどれかになる。 */
export type MotionLevel = "off" | "subtle" | "rich";

export interface MotionPlan {
  level: MotionLevel;

  /** 沈みの総尺（最後のブロックが消え終わるまで）。0 なら沈まない。 */
  sinkMs: number;
  /** 無地を最低これだけ見せる床。待ちではなく「一度素材に戻った」を知覚させるためのもの。 */
  minBlankMs: number;
  /** 無地に入ってからこれを超えて中身が来なければ待ちインジケータを出す。 */
  patienceMs: number;
  /** 浮上の総尺（最後のブロックが出終わるまで）。 */
  riseMs: number;

  /* ---- カスケード（ブロック単位の振り付け）---------------------------- */

  /** 1ブロックが溶けきるのにかける時間。 */
  sinkSpanMs: number;
  /** 先頭ブロックと最後のブロックの出だしの差＝カスケードの幅。0 なら一斉。 */
  sinkStaggerMs: number;
  /** 1ブロックが浮き上がりきるのにかける時間。 */
  riseSpanMs: number;
  riseStaggerMs: number;
  /** 溶けるときのぼかしの最大量(px)。0 ならぼかさない＝ブロック演出をしない。 */
  blurPx: number;

  /* ---- 共有要素の変形（morph.ts）------------------------------------- */

  /**
   * 選んだものが行き先の形へ飛ぶ時間。0 なら変形しない。
   *
   * ★ これはページ全体の演出とは別建て。カスケードが「装飾」なのに対し、
   *   変形は「押したものと開いた画面が同じものだ」という**説明**なので、
   *   控えめでも動かす。オフだけが 0。
   */
  morphMs: number;
  /** 出発点の中身から行き先の中身へ入れ替わる時間。 */
  morphFadeMs: number;
}

interface Cascade {
  sinkSpanMs: number;
  sinkStaggerMs: number;
  riseSpanMs: number;
  riseStaggerMs: number;
  minBlankMs: number;
  patienceMs: number;
  blurPx: number;
  morphMs: number;
  morphFadeMs: number;
}

/** 総尺は「1ブロックの尺 + カスケードの幅」で決まる。ここでしか計算しない。 */
const plan = (level: MotionLevel, c: Cascade): MotionPlan => ({
  level,
  ...c,
  sinkMs: c.sinkSpanMs + c.sinkStaggerMs,
  riseMs: c.riseSpanMs + c.riseStaggerMs,
});

const OFF = plan("off", {
  sinkSpanMs: 0,
  sinkStaggerMs: 0,
  riseSpanMs: 0,
  riseStaggerMs: 0,
  minBlankMs: 0,
  patienceMs: 250,
  blurPx: 0,
  morphMs: 0,
  morphFadeMs: 0,
});

/**
 * 控えめ＝既定。沈まないので「無地に戻る間」そのものを持たず、体感待ち時間の
 * 増加がゼロ。ブロック単位のカスケードもぼかしも無く、影が育つだけ
 *（box-shadow の再描画パスが遷移あたり2回から1回に半減する）。
 * リッチを短くした版ではなく、構造を1段外した版。
 */
const SUBTLE = plan("subtle", {
  sinkSpanMs: 0,
  sinkStaggerMs: 0,
  riseSpanMs: 180,
  riseStaggerMs: 0,
  minBlankMs: 0,
  patienceMs: 280,
  blurPx: 0,
  // 控えめでもここは動かす。装飾ではなく「押したものが開いた」という説明だから。
  morphMs: 420,
  morphFadeMs: 190,
});

/**
 * リッチ＝明示的に選んだ人だけの見世物。尺を惜しまない。
 *
 *   沈み(350ms)  色が抜ける → 輪郭がぼやける → 消える を、下のブロックから順に
 *   無地(90ms)   素材だけの面
 *   浮上(680ms)  ぼやけた塊が像を結び → 最後に色が戻る を、上のブロックから順に
 *
 * 合計は 1120ms あるが、体感待ち時間はここではない。最初のブロックが出始めるのは
 * 350 + 90 = 440ms 時点で、残り 680ms は「もう読める画面の上でカスケードが
 * 完了していく時間」。予算を2本立てにしているのはこのため（下の定数）。
 */
const RICH = plan("rich", {
  sinkSpanMs: 220,
  sinkStaggerMs: 130,
  riseSpanMs: 380,
  riseStaggerMs: 300,
  minBlankMs: 90,
  patienceMs: 480,
  blurPx: 5,
  morphMs: 640,
  morphFadeMs: 290,
});

/**
 * 体感速度の予算。「合計」ではなく「最初の中身が出始めるまで」で縛る。
 * ここを超えると操作に対する返事が遅いと感じられる。
 */
export const MOTION_FIRST_PAINT_BUDGET_MS = 500;
/**
 * カスケードが完了するまでの上限。超えると「まだ終わらないのか」に変わる。
 * 振り付けを伸ばすと plan.test.ts が落ちる（＝意図的な契約）。
 */
export const MOTION_TOTAL_BUDGET_MS = 1200;

/**
 * 戻る・進む（ブラウザの POP）では沈みの尺をこの割合にする（2026-12-07 Nori 決定。#19 の (b)）。
 * ブラウザバックは「無料」だと期待されている操作なので、前のページへ戻るのに通常と同じだけ待たせない。
 * 縮めるのは沈みだけ。無地の床と浮上はそのまま（着地の見え方は通常の遷移と揃える）。
 */
export const POP_SINK_RATIO = 0.5;

/**
 * この遷移で実際に使う尺。POP なら沈み（1ブロックの尺とカスケードの幅の両方）を POP_SINK_RATIO 倍にする。
 *
 * ★ タイマー（machine.ts）と CSS の --stage-sink*（stageVars）の両方をこれから作ること。
 *   片方だけ縮めると、ブロックが溶けきる前に無地へ飛ぶ（またはその逆で、溶けたあと待たされる）。
 * ★ POP でないとき・沈まない段階では、受け取った plan をそのまま返す（参照が変わらない）。
 */
export function forNavigation(p: MotionPlan, pop: boolean): MotionPlan {
  if (!pop || p.sinkMs === 0) return p;
  const sinkSpanMs = Math.round(p.sinkSpanMs * POP_SINK_RATIO);
  const sinkStaggerMs = Math.round(p.sinkStaggerMs * POP_SINK_RATIO);
  return { ...p, sinkSpanMs, sinkStaggerMs, sinkMs: sinkSpanMs + sinkStaggerMs };
}

/** 操作してから最初の中身が出始めるまで。 */
export const firstPaintMs = (p: MotionPlan): number => p.sinkMs + p.minBlankMs;
/** チャンクが温かいときの遷移コスト。設定画面に出す値でもある。 */
export const totalMs = (p: MotionPlan): number => p.sinkMs + p.minBlankMs + p.riseMs;

export const MOTION_LABEL: Record<MotionSetting, string> = {
  auto: "自動",
  off: "オフ",
  subtle: "控えめ",
  rich: "リッチ",
};

export const MOTION_NOTE: Record<MotionSetting, string> = {
  auto: "端末に合わせます。ふだんは「控えめ」、端末の「視差効果を減らす」がオンなら「オフ」。",
  off: "ページ遷移の演出をしません。切り替えは即時です。",
  subtle: "沈みません。新しいページだけが影を持って浮き上がります。",
  rich: "ブロックごとに色が抜けて溶け、無地の素材に戻ります。そこから順に像を結び、最後に色が戻ります。",
};

/** 「自動」の解決に使う環境。どちらもメディアクエリで観測する。 */
export interface MotionEnv {
  /** OS の「視差効果を減らす」。 */
  osReduce: boolean;
  /** 主入力がタッチで、ホバーできる装置が1つも無い＝スマホ/タブレット。 */
  touchOnly: boolean;
}

/**
 * 設定と環境から実行プランを決める唯一の場所。
 *
 * 既定は "auto"。設定画面に一度も来ない人に対してはこの関数の判断が全てになる:
 *
 *   OS が視差軽減 → オフ  （WCAG 2.3.3 の「動きを無効化する手段」を既定で満たす）
 *   それ以外       → 控えめ
 *
 * ★ 端末クラス（スマホかPCか）では分岐しない。リッチは尺が1秒を超える見世物で、
 *   PC なら黙って出してよいという性格のものではなくなった。既定は全端末で控えめにし、
 *   リッチは設定画面で明示的に選んだ人だけに出す（Nori 判断 2026-08-01）。
 *   touchOnly は解決には使わないが、設定画面で「この端末では重いかも」と
 *   知らせるために引き続き観測している。
 *
 * ★ フレーム時間を実測して勝手に降格させることはしない。それは明示的に選んだ設定を
 *   裏で書き換えることになり、設定 UI の意味が壊れる。
 *
 * 明示的に選んだ場合はそれが環境より優先される — OS/端末はグローバルな既定で、
 * この画面での選択はより新しく具体的な意思表示だから。黙って上書きはせず、
 * OS 側が reduce のときは設定画面に注記を出す。
 *
 * なお本演出は translate / scale / 回転 / パララックスを一切含まない
 *（影・不透明度・ぼかし・彩度だけ）ので、上書きされても前庭系のトリガーにはならない。
 */
export function resolvePlan(setting: MotionSetting, env: MotionEnv): MotionPlan {
  if (setting === "off") return OFF;
  if (setting === "subtle") return SUBTLE;
  if (setting === "rich") return RICH;
  // auto: 端末に合わせる
  return env.osReduce ? OFF : SUBTLE;
}

/** ブロック単位のカスケードを持つ段階か（＝ディビジョンに印を付ける必要があるか）。 */
export const hasCascade = (p: MotionPlan): boolean => p.blurPx > 0;

/**
 * CSS へ渡す duration/量。ms も px も TS 側だけが持つ（CSS に数字を書かない）。
 * ここに無い値は CSS 側で「尺の何割」として書く。
 */
export function stageVars(p: MotionPlan): Record<string, string> {
  return {
    "--stage-sink": `${p.sinkSpanMs}ms`,
    "--stage-sink-cascade": `${p.sinkStaggerMs}ms`,
    "--stage-sink-total": `${p.sinkMs}ms`,
    "--stage-rise": `${p.riseSpanMs}ms`,
    "--stage-rise-cascade": `${p.riseStaggerMs}ms`,
    "--stage-rise-total": `${p.riseMs}ms`,
    "--stage-blur": `${p.blurPx}px`,
  };
}
