import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ToolPage } from "../../components/ui/ToolPage";
import { useAnalyzerMusics } from "./useAnalyzerMusics";
import { ENVY_ID, type CalculationOptionsV6, type CalculationResultV6 } from "./lib/calculator";
import { DEFAULT_BASE_POINT } from "./lib/constants";
import { parseAmount } from "./lib/inputParsing";
import { byDistanceTo, recommendPlans } from "./lib/recommendPlans";
import { buildModeAChoices, type ModeAChoice } from "./lib/modeAChoices";
import { planWithLastPlay, type LastPlayMode, type LastPlayOutcome } from "./lib/lastPlay";
import { buildFinalRunAnyRequest, type FinalRunAnyRequest } from "./lib/finalRunAnySong";
import { useFinalRunAnySong } from "./useFinalRunAnySong";
import { useFinalRunHint } from "./useFinalRunHint";
import type { UniversalPlan } from "./plan/types";
import { MySekaiStep } from "./steps/MySekaiStep";
import { LiveAdjustStep } from "./steps/LiveAdjustStep";
import { FinalRunStep } from "./steps/FinalRunStep";
import { FinalRunAnySongStep } from "./steps/FinalRunAnySongStep";
import { LastPlayQuestion, type LastPlayAnswer } from "./steps/LastPlayQuestion";
import { PlanExportPanel } from "./steps/PlanExportPanel";
import { VerifyAlert } from "./steps/VerifyAlert";
import type { Adopted, Step2Mode } from "./steps/liveAdjust/types";
import { isModeAOk, isModeBOk } from "./steps/liveAdjust/modeStatus";
import { candidatesForBase, resolveSong } from "./steps/liveAdjust/musicHelpers";
import { byFewerLb, sameVisibleHead, sortBothSides, type EitherOrder } from "./steps/liveAdjust/planOrdering";
import type { SongForBase } from "./steps/liveAdjust/planView";
import { JACKET_BASE } from "./assetPaths";
import { getActiveProfile, type Profile } from "../../lib/profiles";
import { AnalyzerForm } from "./input/AnalyzerForm";
import { FOCUS_ID } from "./input/focusIds";
import { answersError, sameAnswers } from "./input/answers";
import {
  clearSavedRun,
  formatRunAt,
  readSavedRun,
  writeSavedRun,
  type AnalyzerAnswers,
  type SavedRun,
} from "./input/answerStorage";

/**
 * 計算実行時に固定した全入力のスナップショット（R6 §6-1）。
 *
 * 旧 appliedOptions / appliedBonus の2本の ref を1本に統合した。Step2の曲/モード変更
 * による再計算（recalcWithStep2Song / recalcWithStep2Mode）は、生の state を読まず
 * **必ずこのスナップショットだけ**から入力を組み立てる。生 state の読み取りを
 * handleCalc 以外で禁止することで、「計算後にトグルだけ触ってから曲を変える」ような
 * 操作で表示中の結果と違う条件が黙って混ざるのを防ぐ。
 */
interface AppliedInputs {
  current: number;
  target: number;
  talent: number;
  bonus: number;
  hasWorldPass: boolean;
  lastPlaySongId: string;
  lastPlayMode: LastPlayMode;
  finalText: string;
  /** ラストプレイ「曲は問わない」の探索条件（earn かつ曲は問わないのときだけ。v1.37.0）。 */
  finalAnyRequest: FinalRunAnyRequest | null;
  options: CalculationOptionsV6;
}

/** 初回の答え。 */
const DEFAULT_ANSWERS: AnalyzerAnswers = {
  current: "",
  target: "",
  bonus: "",
  // R5: マイセカイ既定OFF（周回者の主用途に合わせる）。
  useMySekai: false,
  talent: "",
  // 既定はブースト（オレンジのゲージ）。マイセカイパスの人は常時ブーストで、ほかの人もブーストにしてから採る前提で案内する。
  boost: true,
  // スコア上限（詳細設定）。空欄・0以下・非数は undefined を渡し、lib 側の既定値に正規化させる。
  maxScore: "",
  // Step3（ラストプレイ）。3択の既定は「指定しない」。
  lastPlayMode: "none",
  finalText: "",
  lastPlaySongId: ENVY_ID,
  lastPlayAnySong: false,
};

/**
 * 画面を開いたときの答え。前回の答え（無ければ既定）に、編成の総合力・ボーナスを重ねる。
 * ★ 編成を登録してあれば編成の値を優先する（2026-12-20 Nori「編成の値を優先」）。総合力はマイセカイの窓を
 *   開いた時点で入っている。ボーナスの i の「編成を登録してあれば自動で入ります」もこれで本当になる。
 *   開いたあとに編成を切り替えても勝手には入れ直さない（押したときだけ。ProfileBar の約束）。
 */
function openingAnswers(saved: SavedRun | null): AnalyzerAnswers {
  const base = saved?.answers ?? DEFAULT_ANSWERS;
  const p = getActiveProfile();
  return {
    ...base,
    talent: p?.power != null ? String(p.power) : base.talent,
    bonus: p?.bonus != null ? String(p.bonus) : base.bonus,
  };
}

/** 保存の読み込み。形が合っても、いまの検証に通らないもの（古い・壊れた値）は黙って捨てて初回の扱いにする。 */
function readValidSavedRun(): SavedRun | null {
  const run = readSavedRun();
  return run && answersError(run.answers) === null ? run : null;
}

/** 入力画面の段階。input = 初回の入力、question = ラストプレイの質問、list = 答えの一覧（計算のあと・2 回目以降）。 */
type View = "input" | "question" | "list";

export default function PointAnalyzer() {
  const { musics, aliases, loading, error: dataError } = useAnalyzerMusics();

  // 前回の答え（2 回目以降）。読み込みは開いたときの 1 回だけ。
  const [saved] = useState(readValidSavedRun);
  const [form, setForm] = useState<AnalyzerAnswers>(() => openingAnswers(saved));
  const patch = useCallback((p: Partial<AnalyzerAnswers>) => setForm((f) => ({ ...f, ...p })), []);
  const [view, setView] = useState<View>(saved ? "list" : "input");
  // 質問の画面をどこから開いたか（戻る・決定の行き先）
  const [questionFrom, setQuestionFrom] = useState<"input" | "list">("input");
  // 一覧の現在ポイントを薄い字にするか。前回の値のまま、まだ触っていない間だけ（保存しない）
  const [currentStale, setCurrentStale] = useState(saved !== null);
  // 出している結果をいつ・どの答えで計算したか。fresh はこの画面で計算したもの（保存から再現したものは false）
  const [run, setRun] = useState<{ at: number; answers: AnalyzerAnswers; fresh: boolean } | null>(null);
  // 前回の結果の再現は、楽曲データが届いたときに 1 回だけ（やり直すを押したら行わない）
  const restoreDone = useRef(false);

  const [finalPlan, setFinalPlan] = useState<UniversalPlan | null>(null);

  // Step2（ライブ調整）。既定はモードA（任意の曲＋ボーナス選択）。
  const [step2Mode, setStep2Mode] = useState<Step2Mode>("songFixed");
  const [step2SongId, setStep2SongId] = useState(ENVY_ID);
  const [modeAChoice, setModeAChoice] = useState<ModeAChoice | null>(null);
  const [adopted, setAdopted] = useState<Adopted>({ kind: "primary" });
  // 基礎点ごとの曲の選び直しは Step② の画面から外した（2026-12-20）。空のまま＝基礎点ごとに最短の曲。
  const [songByBase] = useState<Record<number, string>>({});
  // 2 問目で「どちらでもよい」と答えたか（計算は songFixed で回し、両方のやり方の候補を並べる）と、
  // その中で選んだ候補の key（null は先頭＝所要が最短）。
  const [step2Either, setStep2Either] = useState(false);
  const [eitherPick, setEitherPick] = useState<string | null>(null);
  // どちらでもよいの並べ方（速い順／LB の少ない順）。このセッションの中だけ覚える。
  const [eitherOrder, setEitherOrder] = useState<EitherOrder>("fast");

  const [state, setState] = useState<{
    result: CalculationResultV6;
    lastPlay: LastPlayOutcome;
    finalAny: FinalRunAnyRequest | null;
    /** 計算に使ったボーナス（%）。Step② で「今の編成のまま」を見分けるのに使う。 */
    bonus: number;
    /** 計算に使ったラストプレイの曲。結果の後に答えを直しても、結果の曲の行は計算した曲のまま。 */
    lastPlaySongId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const scrollOnResult = useRef(false);
  // 画面を切り替えたあと、どこへフォーカスを送るか（押したボタンは画面から消えるので、読み上げの位置を失わないように）
  const pendingFocus = useRef<{ id: string; preventScroll?: boolean } | null>(null);
  // 計算実行時に固定した全入力のスナップショット（R6 §6-1）。null は「未計算」。
  const appliedInputs = useRef<AppliedInputs | null>(null);

  useEffect(() => {
    if (!state || !scrollOnResult.current) return;
    scrollOnResult.current = false;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    resultRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [state]);

  useEffect(() => {
    const f = pendingFocus.current;
    if (!f) return;
    pendingFocus.current = null;
    document.getElementById(f.id)?.focus({ preventScroll: f.preventScroll });
  }, [view, state]);

  // 致命傷対策: 新しい計算結果が来るたびに Step2 の採択状態を初期化する。
  // 残額が変わった新しい結果に対して古い代替案の index が無言で横滑りするのを防ぐ。
  useEffect(() => {
    setAdopted({ kind: "primary" });
    setModeAChoice(null);
    setEitherPick(null);
  }, [state]);

  const musicList = useMemo(
    () => musics.map((m) => ({ id: m.id, basePoint: m.basePoint })),
    [musics]
  );

  const step2Song = musics.find((m) => m.id === step2SongId);
  const finalSong = musics.find((m) => m.id === state?.lastPlaySongId);

  // モードA選択肢提示型（R6 §1-4・§2）: 候補は state（liveAdjustment）と選択曲の基礎点から
  // 構築する純関数（buildModeAChoices）。既定選択（先頭＝編成そのまま）へのフォールバックは
  // effectiveModeAChoice で行う（旧 effectiveSweepPlan と同一パターン）。
  // モードB（bonusFixed）表示中は構築しない。calculator の base(=DEFAULT_BASE_POINT) と
  // UI の base(step2Song) が食い違うと sweep 表(~120万 calcLivePt)を UI スレッドで再構築し
  // 単一スロットキャッシュを奪う（破壊者 MEDIUM-3）。songFixed のときだけ構築する。
  const modeAChoices = useMemo(
    () =>
      state && step2Mode === "songFixed"
        ? buildModeAChoices({
            live: state.result.liveAdjustment,
            bonus: appliedInputs.current?.bonus ?? 0,
            base: step2Song?.basePoint ?? DEFAULT_BASE_POINT,
            useMySekai: state.result.useMySekai,
            maxScore: state.result.maxScore,
          })
        : [],
    [state, step2Song, step2Mode]
  );
  const effectiveModeAChoice = modeAChoice ?? modeAChoices[0] ?? null;

  // 「どちらでもよい」: songFixed の計算にそろっている両方のやり方の候補を、所要の短い順に 1 列にする。
  // 曲で合わせる側の曲の解決は、画像（PlanExportPanel）と Step② の 1 枚と同じ resolveSong。
  const songForBonusFixed = useMemo<SongForBase>(
    () => (b) => resolveSong(candidatesForBase(musics, b), songByBase, b),
    [musics, songByBase]
  );
  const eitherFast = useMemo(() => {
    if (!state || !step2Either || step2Mode !== "songFixed") return null;
    const live = state.result.liveAdjustment;
    return sortBothSides({
      multi: isModeBOk(live, live.multi) ? live.multi : undefined,
      choices: isModeAOk(live) ? modeAChoices : [],
      basePoint: step2Song?.basePoint ?? DEFAULT_BASE_POINT,
      currentBonus: state.bonus,
      songForSongFixed: () => step2Song,
      songForBonusFixed,
    });
  }, [state, step2Either, step2Mode, modeAChoices, step2Song, songForBonusFixed]);
  const eitherByLb = useMemo(() => (eitherFast ? byFewerLb(eitherFast) : null), [eitherFast]);
  // 切替が見える所（1 枚目と畳んだまま見える行）を何も変えないなら、切替は出さずに速い順を使う
  const eitherOrderMatters = !!eitherFast && !!eitherByLb && !sameVisibleHead(eitherFast, eitherByLb);
  const eitherOrdered = eitherOrderMatters && eitherOrder === "lb" ? eitherByLb : eitherFast;
  const eitherCurrent = eitherOrdered
    ? (eitherOrdered.find((c) => c.key === eitherPick) ?? eitherOrdered[0] ?? null)
    : null;

  const finalRecommended = useMemo(
    () =>
      state
        ? recommendPlans(state.result.finalRunPlans, byDistanceTo(appliedInputs.current?.bonus ?? 0))
        : [],
    [state]
  );
  const effectiveFinalPlan = finalPlan ?? finalRecommended[0] ?? null;
  // 「曲は問わない」（v1.37.0）。null なら今までどおり（曲を選んだ経路）。探索・採択は hook 側。
  const finalAny = useFinalRunAnySong(state?.finalAny ?? null, state?.result ?? null, musics);
  const anyDone = finalAny?.status === "done" ? finalAny : null;
  // 希望Pt が組めないときの案内（何を変えれば組めるか）。警告と同じ結果を見て、組めないときだけ探す。
  const finalRunHint = useFinalRunHint({
    result: state && finalAny?.status !== "searching" ? (anyDone?.view ?? state.result) : null,
    earn: state?.lastPlay.mode === "earn",
    bonus: state?.bonus ?? 0,
    anyBasePoints: state?.finalAny?.basePoints ?? null,
  });

  const resolveBasePoint = (songId: string): number =>
    musicList.find((m) => m.id === songId)?.basePoint ?? DEFAULT_BASE_POINT;

  /**
   * Step2 モードAの基礎点の組み立て規則（R6 §6-2・弱点6の是正）。
   *
   * モードB（bonusFixed）表示中は隠れた曲選択（step2SongId）が計算に届かないよう、
   * songFixed のときだけ選択曲の基礎点を読む1本の funnel にする。
   * これで「モードB・非既定の step2SongId」でも既定曲と同じ計算条件になる。
   */
  const computeStep2ABase = (mode: Step2Mode, songId: string): number =>
    mode === "songFixed" ? resolveBasePoint(songId) : DEFAULT_BASE_POINT;

  /** appliedInputs スナップショットから calculatePlanV6 を1回呼び、結果を state に反映する。 */
  const recalcFromSnapshot = (snap: AppliedInputs, options: CalculationOptionsV6) => {
    appliedInputs.current = { ...snap, options };
    const { result, lastPlay } = planWithLastPlay(
      {
        currentPt: snap.current,
        targetPt: snap.target,
        talent: snap.talent,
        bonus: snap.bonus,
        hasWorldPass: snap.hasWorldPass,
        // 曲は問わないときは隠れた曲（前に選んだ曲）を計算に届かせず、既定のエビで固定する。
        // ③ と判定は採択した基礎点で差し替える（resultForBase）。前段は曲に依存しない。
        lastPlaySongId: snap.finalAnyRequest ? ENVY_ID : snap.lastPlaySongId,
        musicsList: musicList,
        options,
      },
      snap.lastPlayMode,
      snap.finalText
    );
    setState({
      result,
      lastPlay,
      finalAny: snap.finalAnyRequest,
      bonus: snap.bonus,
      lastPlaySongId: snap.lastPlaySongId,
    });
  };

  function reject(msg: string) {
    setState(null);
    setError(msg);
  }

  /**
   * 答えから計算する。開始（2 回目以降）・質問の確定・前回の結果の再現の 3 つの入口が、すべてここを通る。
   * 生の入力（form）は読まず、渡された答えだけを読む（「指定しない」を押した直後は form がまだ古いため）。
   * @param restore 保存から前回の結果を再現するとき。スクロールしない・保存しない・時刻は保存のまま・検証で落ちたら黙って出さない。
   */
  const handleCalc = (a: AnalyzerAnswers, restore?: SavedRun) => {
    if (musics.length === 0)
      return reject("楽曲データを読み込み中です。少し待ってから再度お試しください。");
    const err = answersError(a);
    if (err) {
      if (!restore) reject(err);
      return;
    }
    const c = parseAmount(a.current);
    const tv = parseAmount(a.target);
    const tal = parseAmount(a.talent);
    const bon = parseAmount(a.bonus, true);
    setError(null);
    scrollOnResult.current = !restore;
    const ms = parseAmount(a.maxScore);
    const options: CalculationOptionsV6 = {
      useMySekai: a.useMySekai,
      maxScore: ms > 0 ? ms : undefined,
      integrated: { step2ABase: computeStep2ABase(step2Mode, step2SongId) },
    };
    setFinalPlan(null);
    setModeAChoice(null);
    // 全入力をここで一括固定する（handleCalc がスナップショットの唯一の書き手）。
    // 「曲は問わない」の探索条件もここで作る。Step② の再計算は同じものを引き継ぐので探し直さない。
    const finalAnyRequest =
      a.lastPlayMode === "earn" && a.lastPlayAnySong
        ? buildFinalRunAnyRequest({ finalText: a.finalText, bonus: bon, maxScore: options.maxScore, musics: musicList })
        : null;
    recalcFromSnapshot(
      {
        current: c,
        target: tv,
        talent: tal,
        bonus: bon,
        // 変数名 hasWorldPass は保存済みの値との互換のため据え置き（中身はブーストで採るか）。
        hasWorldPass: a.boost,
        lastPlaySongId: a.lastPlaySongId,
        lastPlayMode: a.lastPlayMode,
        finalText: a.finalText,
        finalAnyRequest,
        options,
      },
      options
    );
    const at = restore ? restore.at : Date.now();
    setRun({ at, answers: a, fresh: !restore });
    if (restore) return;
    writeSavedRun({ at, answers: a });
    setCurrentStale(false);
    // 質問の「決定」から計算したときは押したボタンが消えるので、結果の見出しへ（スクロールは上の effect が行う）
    if (view === "question") pendingFocus.current = { id: FOCUS_ID.result, preventScroll: true };
    setView("list");
  };

  // 2 回目以降に開いたとき、前回の答えで同じ計算をもう一度回して「前回の結果」を出す（結果そのものは保存しない）。
  // handleCalc は描画のたびに作り直されるので、最新のものを ref で渡す（楽曲データが届いた 1 回だけ呼ぶ）。
  const handleCalcRef = useRef(handleCalc);
  useEffect(() => {
    handleCalcRef.current = handleCalc;
  });
  useEffect(() => {
    if (restoreDone.current || musics.length === 0 || !saved) return;
    restoreDone.current = true;
    handleCalcRef.current(saved.answers, saved);
  }, [musics, saved]);

  /** シミュレーション開始。初回はラストプレイの質問へ、2 回目以降（一覧）は前回の答えのまま計算する。 */
  const handleStart = () => {
    if (view === "list") return handleCalc(form);
    if (musics.length === 0)
      return reject("楽曲データを読み込み中です。少し待ってから再度お試しください。");
    // ラストプレイはまだ聞いていないので、希望Pt の検証は質問の「決定」で行う
    const err = answersError(form, { lastPlay: false });
    if (err) return reject(err);
    setError(null);
    setQuestionFrom("input");
    setView("question");
  };

  const handleEditLastPlay = () => {
    setError(null);
    setQuestionFrom("list");
    setView("question");
  };

  /** ラストプレイの答えを確定する。初回はそのまま計算し、一覧から直したときは一覧へ戻る（計算は開始で）。 */
  const handleCommitLastPlay = (lp: LastPlayAnswer) => {
    const next: AnalyzerAnswers = {
      ...form,
      lastPlayMode: lp.mode,
      finalText: lp.finalText,
      lastPlaySongId: lp.songId,
      lastPlayAnySong: lp.anySong,
    };
    setForm(next);
    if (questionFrom === "list") {
      pendingFocus.current = { id: FOCUS_ID.lastPlayRow };
      setView("list");
      return;
    }
    handleCalc(next);
  };

  /** やり直す: 答えと前回の結果を消して、初回の入力に戻す。 */
  const handleRedo = () => {
    clearSavedRun();
    restoreDone.current = true;
    appliedInputs.current = null;
    setForm(openingAnswers(null));
    setState(null);
    setRun(null);
    setError(null);
    setCurrentStale(false);
    pendingFocus.current = { id: FOCUS_ID.current };
    setView("input");
  };

  const applyProfile = (p: Profile) =>
    patch({
      ...(p.power != null ? { talent: String(p.power) } : {}),
      ...(p.bonus != null ? { bonus: String(p.bonus) } : {}),
    });

  // Step2モードAで曲を変えたときの再計算（検証済み前提・スクロールはしない）。
  // appliedInputs のみから読み、options.integrated.step2ABase だけ差し替える。
  const recalcWithStep2Song = (newId: string) => {
    setStep2SongId(newId);
    const snap = appliedInputs.current;
    if (!snap) return; // 未計算なら no-op（曲IDのstateだけ更新して終わる）
    const options: CalculationOptionsV6 = {
      ...snap.options,
      integrated: { step2ABase: computeStep2ABase(step2Mode, newId) },
    };
    setModeAChoice(null);
    recalcFromSnapshot(snap, options);
  };

  // Step2モード切替時の再計算（R6 §6-2）。表示中モードと計算条件を必ず一致させる。
  const recalcWithStep2Mode = (newMode: Step2Mode) => {
    setStep2Mode(newMode);
    const snap = appliedInputs.current;
    if (!snap) return; // 未計算なら no-op
    const options: CalculationOptionsV6 = {
      ...snap.options,
      integrated: { step2ABase: computeStep2ABase(newMode, step2SongId) },
    };
    setModeAChoice(null);
    recalcFromSnapshot(snap, options);
  };

  return (
    <ToolPage morphKey="tool:analyzer" title="ポイント調整アナライザー" icon="analytics">
      {dataError && (
        <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
          {dataError}
        </div>
      )}
      {view === "question" ? (
        <LastPlayQuestion
          initial={{
            mode: form.lastPlayMode,
            finalText: form.finalText,
            songId: form.lastPlaySongId,
            anySong: form.lastPlayAnySong,
          }}
          gap={parseAmount(form.target) - parseAmount(form.current)}
          musics={musics}
          aliases={aliases}
          jacketBase={JACKET_BASE}
          error={error}
          onBack={() => {
            setError(null);
            pendingFocus.current = { id: questionFrom === "list" ? FOCUS_ID.lastPlayRow : FOCUS_ID.start };
            setView(questionFrom);
          }}
          onCommit={handleCommitLastPlay}
        />
      ) : (
        <AnalyzerForm
          view={view}
          answers={form}
          patch={patch}
          currentStale={currentStale}
          onCurrentChecked={() => setCurrentStale(false)}
          loading={loading}
          error={error}
          onStart={handleStart}
          onRedo={handleRedo}
          onEditLastPlay={handleEditLastPlay}
          applyProfile={applyProfile}
        />
      )}

      {/* 質問の画面の間は結果を隠すだけ（外さない。Step② の答えなど結果の中の状態を消さないため） */}
      <div ref={resultRef} hidden={view === "question"} className="scroll-mt-20 space-y-6 empty:hidden">
        {state && (
          <>
            {run && (
              <h2 id={FOCUS_ID.result} tabIndex={-1} className="text-base font-bold text-slate-700 outline-none">
                {/* 「今回」はこの画面で計算し、そのあと答えを変えていないときだけ。変えたら「前回」に戻る */}
                {run.fresh && sameAnswers(run.answers, form) ? "今回の結果" : "前回の結果"}（{formatRunAt(run.at)}）
              </h2>
            )}
            {/* 曲は問わないときは、探し終えて採択した基礎点の結果で判定する（探している間は出さない）。 */}
            {finalAny?.status !== "searching" && (
              <VerifyAlert
                result={anyDone?.view ?? state.result}
                anySong={finalAny !== null}
                finalRunHint={finalRunHint}
              />
            )}
            <MySekaiStep result={state.result} />
            <LiveAdjustStep
              result={state.result}
              bonus={state.bonus}
              musics={musics}
              aliases={aliases}
              jacketBase={JACKET_BASE}
              step2Mode={step2Mode}
              onStep2ModeChange={recalcWithStep2Mode}
              step2Song={step2Song}
              onChangeStep2Song={recalcWithStep2Song}
              modeAChoices={modeAChoices}
              modeAChoice={effectiveModeAChoice}
              onSelectModeAChoice={setModeAChoice}
              adopted={adopted}
              onAdopt={setAdopted}
              songByBase={songByBase}
              either={
                eitherOrdered
                  ? {
                      ordered: eitherOrdered,
                      current: eitherCurrent,
                      order: eitherOrderMatters ? eitherOrder : null,
                    }
                  : null
              }
              onEitherChange={(v) => {
                setStep2Either(v);
                setEitherPick(null);
              }}
              onEitherPick={setEitherPick}
              onEitherOrderChange={(o) => {
                // 並べ方を替えたら、手で選んだ案は外して新しい並びの先頭を 1 枚にする
                setEitherOrder(o);
                setEitherPick(null);
              }}
            />
            {finalAny ? (
              <FinalRunAnySongStep
                state={finalAny}
                result={state.result}
                musics={musics}
                aliases={aliases}
                jacketBase={JACKET_BASE}
              />
            ) : (
              state.lastPlay.mode !== "none" && (
                <FinalRunStep
                  result={state.result}
                  lastPlay={state.lastPlay}
                  bonus={appliedInputs.current?.bonus ?? 0}
                  jacketBase={JACKET_BASE}
                  selectedSong={finalSong}
                  selectedPlan={finalPlan}
                  onSelectPlan={setFinalPlan}
                />
              )
            )}
            {finalAny?.status !== "searching" && (
              <PlanExportPanel
                result={anyDone?.view ?? state.result}
                lastPlay={state.lastPlay}
                step2Mode={eitherCurrent ? eitherCurrent.side : step2Mode}
                musics={musics}
                songByBase={songByBase}
                adopted={eitherCurrent?.side === "bonusFixed" ? eitherCurrent.adopted : adopted}
                step2Song={step2Song}
                modeAChoice={eitherCurrent?.side === "songFixed" ? eitherCurrent.choice : effectiveModeAChoice}
                finalSong={anyDone ? anyDone.song : finalSong}
                finalPlan={anyDone ? anyDone.plan : effectiveFinalPlan}
                jacketBase={JACKET_BASE}
              />
            )}
          </>
        )}
      </div>
    </ToolPage>
  );
}
