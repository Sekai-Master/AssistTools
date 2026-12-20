import { useCallback, useMemo, useRef, useState } from "react";
import { StepSection } from "./StepSection";
import { NeuButton } from "../../../components/ui/NeuButton";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SongSearchModal } from "../../../components/SongSearchModal";
import type { AliasEntry } from "../../bingo/useBingoMusics";
import type { CalculationResultV6 } from "../lib/calculator";
import { DEFAULT_BASE_POINT } from "../lib/constants";
import type { ModeAChoice } from "../lib/modeAChoices";
import type { MultiLiveAdjustResult } from "../lib/multiLiveAdjust";
import { candidatesForBase, resolveSong } from "./liveAdjust/musicHelpers";
import { AdjustmentNgPanels } from "./liveAdjust/NgPanels";
import { eitherOfAnswers, isModeAOk, isModeBOk, modeOfAnswers } from "./liveAdjust/modeStatus";
import { NextPlanCard } from "./liveAdjust/NextPlanCard";
import { OtherWays, type OtherWay } from "./liveAdjust/OtherWays";
import {
  sortPlansByDuration,
  withOtherSideInHead,
  type BothSideCandidate,
  type EitherOrder,
} from "./liveAdjust/planOrdering";
import { getAdoptedPlan, modeBCandidates } from "./liveAdjust/planSelection";
import {
  buildAltView,
  buildPlanView,
  planOfChoice,
  timeForSongs,
  type PlanView,
  type SongForBase,
} from "./liveAdjust/planView";
import { StepQuestions } from "./liveAdjust/StepQuestions";
import type { Adopted, Step2Answers, Step2Mode, SuggestMusic } from "./liveAdjust/types";

const UNANSWERED: Step2Answers = { bonus: null, song: null };

/** 答え（表示用）。問いの選択肢と同じ言葉で並べる。 */
function answerLabels(a: Step2Answers): string[] {
  const out = [`ボーナス ${a.bonus === "use" ? "使う" : "使わない"}`];
  if (a.bonus === "change") out.push(`曲 ${a.song === "either" ? "どちらでもよい" : "そのまま"}`);
  return out;
}

/** 曲で合わせる（モード B）の 1 枚と、ほかのやり方。 */
function useModeBResult(
  multi: MultiLiveAdjustResult | undefined,
  adopted: Adopted,
  onAdopt: (a: Adopted) => void,
  songFor: SongForBase,
  bonus: number,
  onPicked: () => void
): { view: PlanView; ways: OtherWay[] } | null {
  return useMemo(() => {
    if (!multi || multi.status !== "OK") return null;
    // 画像（PlanExportPanel）と同じ解決で 1 枚を決める
    const plan = getAdoptedPlan(multi, adopted);
    if (!plan) return null;
    const view = buildPlanView(plan, songFor, bonus);
    const refs = modeBCandidates(multi);
    const byPlan = new Map(refs.map((r) => [r.plan, r.adopted] as const));
    const ways = sortPlansByDuration(
      refs.map((r) => r.plan),
      timeForSongs(songFor)
    )
      .filter((o) => o.plan !== plan)
      .map((o): OtherWay => ({
        key: JSON.stringify(byPlan.get(o.plan)),
        view: buildAltView(buildPlanView(o.plan, songFor, bonus), view, "song"),
        onPick: () => {
          onAdopt(byPlan.get(o.plan) as Adopted);
          onPicked();
        },
      }));
    return { view, ways };
  }, [multi, adopted, onAdopt, songFor, bonus, onPicked]);
}

/** 2 問目で「どちらでもよい」と答えたときに親が渡す、両方のやり方を所要の短い順に並べた候補。 */
export interface EitherCandidates {
  ordered: BothSideCandidate[];
  /** 今の 1 枚（選んだ候補、未選択なら先頭）。候補が無ければ null。 */
  current: BothSideCandidate | null;
  /** 並べ方。切替が何も変えないときは null（切替を出さない）。 */
  order: EitherOrder | null;
}

const ORDER_OPTIONS: { value: EitherOrder; label: string }[] = [
  { value: "fast", label: "速い順" },
  { value: "lb", label: "LB の少ない順" },
];

/**
 * Step2: ライブで残りを合わせる。
 *
 * 2026-12-20 に、モード（編成で合わせる／曲で合わせる）の切替タブを問いに言い換えた。
 * 「今のボーナス値を使いますか？」→（使わないときだけ）「曲は今のままにしますか？」に答えると、
 * 結果の 1 枚「次にやること」と、畳んだ「ほかのやり方」が出る。
 * モードの中身・探索・既定の選び方は変えていない。モードは親（PointAnalyzer）が持ち、
 * 切り替えは必ず onStep2ModeChange（再計算つき）を通す。ここで持つのは問いの答えだけ。
 * 2 問目の「どちらでもよい」は songFixed の計算で両方のやり方の候補をそろえ、親が所要の短い順に
 * 並べたもの（either）を出す。画像も同じ候補を使う。
 */
export function LiveAdjustStep({
  result,
  bonus,
  musics = [],
  aliases = [],
  jacketBase,
  step2Mode,
  onStep2ModeChange,
  step2Song,
  onChangeStep2Song,
  modeAChoices,
  modeAChoice,
  onSelectModeAChoice,
  adopted,
  onAdopt,
  songByBase,
  either,
  onEitherChange,
  onEitherPick,
  onEitherOrderChange,
}: {
  result: CalculationResultV6;
  /** 計算に使った今のボーナス（%）。「今の編成のまま」の見分けに使う。 */
  bonus: number;
  musics?: ReadonlyArray<SuggestMusic>;
  aliases?: AliasEntry[];
  jacketBase: string;
  step2Mode: Step2Mode;
  onStep2ModeChange: (mode: Step2Mode) => void;
  step2Song?: SuggestMusic;
  onChangeStep2Song: (id: string) => void;
  modeAChoices: ModeAChoice[];
  modeAChoice: ModeAChoice | null;
  onSelectModeAChoice: (choice: ModeAChoice | null) => void;
  adopted: Adopted;
  onAdopt: (a: Adopted) => void;
  songByBase: Record<number, string>;
  /** 「どちらでもよい」の候補。親が songFixed の計算から組む。そう答えていないときは null。 */
  either: EitherCandidates | null;
  onEitherChange: (either: boolean) => void;
  onEitherPick: (key: string) => void;
  onEitherOrderChange: (order: EitherOrder) => void;
}) {
  const [answers, setAnswers] = useState<Step2Answers>(UNANSWERED);
  const [songPicker, setSongPicker] = useState(false);
  const cardRef = useRef<HTMLElement>(null);

  const live = result.liveAdjustment;
  const multi = live.multi;
  const isEither = eitherOfAnswers(answers);
  // footer は選んでいるモード単独の判定（modeStatus.ts・NgPanels と共通）にそろえる（R6 §6-4）。
  // どちらでもよいときは、どちらかで合わせられれば OK。
  const modeOk = isEither
    ? isModeAOk(live) || isModeBOk(live, multi)
    : step2Mode === "songFixed"
      ? isModeAOk(live)
      : isModeBOk(live, multi);
  const reached = result.currentPt + result.mySekaiAllocation.totalPt + (modeOk ? live.requiredPt : 0);

  const answered = modeOfAnswers(answers) !== null;
  const answer = (next: Step2Answers) => {
    setAnswers(next);
    const mode = modeOfAnswers(next);
    if (mode) onEitherChange(eitherOfAnswers(next));
    // モードで計算の条件（step2ABase・確保額）が変わるので、変わるときだけ再計算を通す
    if (mode && mode !== step2Mode) onStep2ModeChange(mode);
  };
  // 調整できないときの「もう片方で合わせる」。答えも、そのやり方の答えに書き換える。
  const switchTo = (mode: Step2Mode) =>
    answer(mode === "songFixed" ? { bonus: "change", song: "keep" } : { bonus: "use", song: null });

  const onPicked = useCallback(() => cardRef.current?.scrollIntoView({ block: "nearest" }), []);

  // 曲で合わせる: 基礎点ごとに、選んだ曲（無ければ最短の曲）
  const songForB = useMemo<SongForBase>(
    () => (b) => resolveSong(candidatesForBase(musics, b), songByBase, b),
    [musics, songByBase]
  );
  const modeB = useModeBResult(multi, adopted, onAdopt, songForB, bonus, onPicked);

  // 編成で合わせる: 曲は 1 つに固定
  const modeA = useMemo(() => {
    if (!modeAChoice) return null;
    const base = step2Song?.basePoint ?? DEFAULT_BASE_POINT;
    const songFor: SongForBase = () => step2Song;
    const view = buildPlanView(planOfChoice(modeAChoice, base), songFor, bonus);
    const ways = modeAChoices
      .filter((c) => c.id !== modeAChoice.id)
      .map(
        (c): OtherWay => ({
          key: c.id,
          view: buildAltView(buildPlanView(planOfChoice(c, base), songFor, bonus), view, "bonus"),
          onPick: () => {
            onSelectModeAChoice(c);
            onPicked();
          },
        })
      );
    return { view, ways };
  }, [modeAChoice, modeAChoices, step2Song, bonus, onSelectModeAChoice, onPicked]);

  // どちらでもよい: 親が並べた候補の今の 1 枚と、残りの候補
  const songForA = useMemo<SongForBase>(() => () => step2Song, [step2Song]);
  // 親は either を毎回新しいオブジェクトで渡すので、中身（親で memo 済みの配列と、その要素）で比べる
  const eitherOrdered = either?.ordered;
  const eitherCurrent = either?.current;
  const eitherResult = useMemo(() => {
    if (!eitherOrdered || !eitherCurrent) return null;
    const current = eitherCurrent;
    const songForSide = (c: BothSideCandidate) => (c.side === "bonusFixed" ? songForB : songForA);
    const view = buildPlanView(current.plan, songForSide(current), bonus);
    // 畳んだまま見える行に、1 枚と違うやり方の案を必ず 1 件入れる
    const rows = withOtherSideInHead(
      eitherOrdered.filter((c) => c.key !== current.key),
      current.side
    );
    const ways = rows.map(
      (c): OtherWay => ({
        key: c.key,
        view: buildAltView(buildPlanView(c.plan, songForSide(c), bonus), view, "both"),
        onPick: () => {
          onEitherPick(c.key);
          onPicked();
        },
      })
    );
    return { view, ways };
  }, [eitherOrdered, eitherCurrent, songForA, songForB, bonus, onEitherPick, onPicked]);

  const shown = isEither ? eitherResult : step2Mode === "songFixed" ? modeA : modeB;

  return (
    <StepSection unit="ln" title="② ライブ調整" footerLabel="このステップ完了時" footerValue={reached}>
      <p className="mb-4 text-sm text-slate-500">
        <span className="font-bold" style={{ color: "var(--unit-text)" }}>
          {live.requiredPt.toLocaleString()}
        </span>{" "}
        Pt を獲得します。
      </p>

      {live.requiredPt > 0 &&
        (!answered ? (
          <StepQuestions answers={answers} songTitle={step2Song?.title ?? "今の曲"} onAnswer={answer} />
        ) : (
          <>
            {modeOk ? (
              shown && (
                <>
                  {isEither && either?.order && (
                    <SegmentedControl
                      ariaLabel="並べ方"
                      className="mb-3"
                      buttonClassName="min-h-11"
                      options={ORDER_OPTIONS}
                      value={either.order}
                      onChange={onEitherOrderChange}
                    />
                  )}
                  <NextPlanCard
                    ref={cardRef}
                    view={shown.view}
                    songAction={
                      step2Mode === "songFixed" &&
                      !isEither && (
                        <NeuButton className="hit-44 shrink-0 !px-3 !py-1 !text-xs" onClick={() => setSongPicker(true)}>
                          曲を変える
                        </NeuButton>
                      )
                    }
                  />
                  <OtherWays ways={shown.ways} />
                </>
              )
            ) : (
              <AdjustmentNgPanels live={live} multi={multi} mode={step2Mode} either={isEither} onSwitchMode={switchTo} />
            )}
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
              {answerLabels(answers).map((t) => (
                <span key={t} className="whitespace-nowrap">
                  {t}
                </span>
              ))}
              <button
                type="button"
                className="hit-44 ml-auto font-bold"
                style={{ color: "var(--unit-text)" }}
                onClick={() => setAnswers(UNANSWERED)}
              >
                やり直す
              </button>
            </div>
          </>
        ))}

      {songPicker && (
        <SongSearchModal
          musics={[...musics]}
          aliases={aliases}
          jacketBase={jacketBase}
          title="調整に使う楽曲を選択"
          meta={(m) => `基礎点 ${m.basePoint}`}
          onSelect={(m) => {
            onChangeStep2Song(m.id);
            onSelectModeAChoice(null);
            setSongPicker(false);
          }}
          onClose={() => setSongPicker(false)}
        />
      )}
    </StepSection>
  );
}
