import { useCallback, useMemo, useRef, useState } from "react";
import { StepSection } from "./StepSection";
import { NeuButton } from "../../../components/ui/NeuButton";
import { SongSearchModal } from "../../../components/SongSearchModal";
import type { AliasEntry } from "../../bingo/useBingoMusics";
import type { CalculationResultV6 } from "../lib/calculator";
import { DEFAULT_BASE_POINT } from "../lib/constants";
import type { ModeAChoice } from "../lib/modeAChoices";
import type { MultiLiveAdjustResult } from "../lib/multiLiveAdjust";
import { candidatesForBase, resolveSong } from "./liveAdjust/musicHelpers";
import { AdjustmentNgPanels } from "./liveAdjust/NgPanels";
import { isModeAOk, isModeBOk, modeOfAnswers } from "./liveAdjust/modeStatus";
import { NextPlanCard } from "./liveAdjust/NextPlanCard";
import { OtherWays, type OtherWay } from "./liveAdjust/OtherWays";
import { sortPlansByDuration } from "./liveAdjust/planOrdering";
import { getAdoptedPlan, modeBCandidates } from "./liveAdjust/planSelection";
import { buildAltView, buildPlanView, planOfChoice, type PlanView, type SongForBase } from "./liveAdjust/planView";
import { StepQuestions } from "./liveAdjust/StepQuestions";
import type { Adopted, Step2Answers, Step2Mode, SuggestMusic } from "./liveAdjust/types";

const UNANSWERED: Step2Answers = { bonus: null, song: null };

/** 答え（表示用）。問いの選択肢と同じ言葉で並べる。 */
function answerLabels(a: Step2Answers): string[] {
  const out = [`ボーナス ${a.bonus === "use" ? "使う" : "使わない"}`];
  if (a.bonus === "change") out.push(`曲 ${a.song === "change" ? "変えてもよい" : "そのまま"}`);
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
    const timeFor = (b: number) => {
      const t = songFor(b)?.musicTime;
      return t !== undefined && t > 0 ? t : undefined;
    };
    const ways = sortPlansByDuration(
      refs.map((r) => r.plan),
      timeFor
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

/**
 * Step2: ライブで残りを合わせる。
 *
 * 2026-12-20 に、モード（編成で合わせる／曲で合わせる）の切替タブを問いに言い換えた。
 * 「今のボーナス値を使いますか？」→（使わないときだけ）「曲は今のままにしますか？」に答えると、
 * 結果の 1 枚「次にやること」と、畳んだ「ほかのやり方」が出る。
 * モードの中身・探索・既定の選び方は変えていない。モードは親（PointAnalyzer）が持ち、
 * 切り替えは必ず onStep2ModeChange（再計算つき）を通す。ここで持つのは問いの答えだけ。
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
}) {
  const [answers, setAnswers] = useState<Step2Answers>(UNANSWERED);
  const [songPicker, setSongPicker] = useState(false);
  const cardRef = useRef<HTMLElement>(null);

  const live = result.liveAdjustment;
  const multi = live.multi;
  // footer は選んでいるモード単独の判定（modeStatus.ts・NgPanels と共通）にそろえる（R6 §6-4）。
  const modeOk = step2Mode === "songFixed" ? isModeAOk(live) : isModeBOk(live, multi);
  const reached = result.currentPt + result.mySekaiAllocation.totalPt + (modeOk ? live.requiredPt : 0);

  const answered = modeOfAnswers(answers) !== null;
  const answer = (next: Step2Answers) => {
    setAnswers(next);
    const mode = modeOfAnswers(next);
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

  const shown = step2Mode === "songFixed" ? modeA : modeB;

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
                  <NextPlanCard
                    ref={cardRef}
                    view={shown.view}
                    songAction={
                      step2Mode === "songFixed" && (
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
              <AdjustmentNgPanels live={live} multi={multi} mode={step2Mode} onSwitchMode={switchTo} />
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
