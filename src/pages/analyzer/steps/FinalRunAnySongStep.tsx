import { useState } from "react";
import { StepSection } from "./StepSection";
import { PlanSelectionUI } from "../plan/PlanSelectionUI";
import { NeuButton } from "../../../components/ui/NeuButton";
import { SongSearchModal } from "../../../components/SongSearchModal";
import type { AliasEntry } from "../../bingo/useBingoMusics";
import type { CalculationResultV6 } from "../lib/calculator";
import {
  type FinalRunBaseOption,
  pickRandomOtherSong,
} from "../lib/finalRunAnySong";
import { RECOMMEND_LIMIT } from "../lib/recommendPlans";
import { formatPlayBadges } from "../lib/eventBadges";
import type { FinalRunAnyState } from "../useFinalRunAnySong";
import { onJacketError } from "../../../lib/img";
import { cn } from "../../../lib/utils";
import type { SuggestMusic } from "./liveAdjust/types";
import { candidatesForBase } from "./liveAdjust/musicHelpers";

type Done = Extract<FinalRunAnyState, { status: "done" }>;

const songLabel = (m: SuggestMusic) =>
  m.musicTime > 0 ? `${m.title}（${Math.round(m.musicTime)}秒）` : m.title;

/**
 * Step3: ラストプレイ「曲は問わない」。曲を選んだときの FinalRunStep と同じ見せ方
 * （採択中の曲＋推奨カード＋全プラン一覧）を採択中の基礎点1つぶんだけ開き、
 * ほかの基礎点は1行の要約で並べる（最大 28 種類を全部開くとスマホで長くなりすぎるため）。
 */
export function FinalRunAnySongStep({
  state,
  result,
  musics,
  aliases,
  jacketBase,
}: {
  state: FinalRunAnyState;
  /** 計算本体の結果。合計（finalEstimatedPt）は基礎点で変わらないので、探している間もこれで出せる。 */
  result: CalculationResultV6;
  musics: ReadonlyArray<SuggestMusic>;
  aliases: AliasEntry[];
  jacketBase: string;
}) {
  const pt = result.finalRunPt;
  const searchedBases = state.request.basePoints.length;

  return (
    <StepSection
      unit="n25"
      title={`③ ラストプレイ（${pt.toLocaleString()}・未指定）`}
      footerLabel="このステップ完了時"
      // FinalRunStep の「現在＋①＋②（組めたとき）＋③」と同じ値。計算本体がこの名前で持っている。
      footerValue={result.finalEstimatedPt}
    >
      {state.status === "searching" ? (
        <p
          role="status"
          className="rounded-xl bg-neu p-4 text-center text-sm text-slate-500 shadow-neu-inset"
        >
          基礎点ごとに探しています（{state.searched} / {searchedBases} 種類）
        </p>
      ) : state.options.length === 0 || !state.option ? (
        <div className="rounded-xl bg-rose-50 p-6 text-center text-sm text-rose-600">
          {`どの基礎点の曲でも ${pt.toLocaleString()} Pt をちょうど取れるプランは見つかりませんでした。希望ポイントを見直してください。`}
        </div>
      ) : (
        <FoundOptions
          state={state}
          option={state.option}
          pt={pt}
          musics={musics}
          aliases={aliases}
          jacketBase={jacketBase}
        />
      )}
    </StepSection>
  );
}

function FoundOptions({
  state,
  option,
  pt,
  musics,
  aliases,
  jacketBase,
}: {
  state: Done;
  option: FinalRunBaseOption;
  pt: number;
  musics: ReadonlyArray<SuggestMusic>;
  aliases: AliasEntry[];
  jacketBase: string;
}) {
  const [pickerBase, setPickerBase] = useState<number | null>(null);
  const song = state.song;
  const jacketSrc = song ? `${jacketBase}${song.jacketLink}` : undefined;
  const sameBaseCount = musics.filter(
    (m) => m && m.basePoint === option.basePoint,
  ).length;
  const head = state.options.slice(0, RECOMMEND_LIMIT);
  const rest = state.options.slice(RECOMMEND_LIMIT);

  const row = (o: FinalRunBaseOption) => (
    <BaseRow
      key={o.basePoint}
      option={o}
      song={state.songForBase(o.basePoint)}
      selected={o.basePoint === option.basePoint}
      onSelect={() => state.selectBase(o.basePoint)}
    />
  );

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">
        {`${state.options.length} 種類の基礎点で見つかりました。`}
      </p>

      <div className="mb-4">
        <div className="flex items-center gap-3">
          {jacketSrc ? (
            <img
              src={jacketSrc}
              alt=""
              className="h-12 w-12 rounded-lg object-cover shadow-neu-sm shrink-0"
              onError={onJacketError}
            />
          ) : (
            <div className="h-12 w-12 rounded-lg bg-neu shadow-neu-inset shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-slate-700">
              {song
                ? song.title
                : `基礎点 ${option.basePoint} の曲（候補なし）`}
            </p>
            <p className="text-xs tabular-nums text-slate-500">
              基礎点 {option.basePoint} ・ 同じ基礎点の曲 {sameBaseCount} 曲 ・{" "}
              {formatPlayBadges(pt)}
            </p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <NeuButton
            className="!px-3 !py-1.5 !text-xs"
            onClick={() => setPickerBase(option.basePoint)}
          >
            曲を変える
          </NeuButton>
          <NeuButton
            className="!px-3 !py-1.5 !text-xs"
            disabled={sameBaseCount < 2}
            onClick={() => {
              const next = pickRandomOtherSong(
                candidatesForBase(musics, option.basePoint),
                song?.id,
              );
              if (next) state.pickSong(option.basePoint, next.id);
            }}
          >
            ランダムに選曲
          </NeuButton>
        </div>
      </div>

      <PlanSelectionUI
        plans={option.plans}
        recommendedPlans={option.recommended}
        selectedPlan={state.selectedPlan}
        onSelectPlan={state.selectPlan}
        modalTitle={`ラストプレイ 調整プラン一覧（基礎点 ${option.basePoint}）`}
        jacketSrc={jacketSrc}
        songTitle={song?.title}
      />

      <div className="mt-6">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          基礎点を選ぶ
        </h3>
        <ul className="space-y-2">{head.map(row)}</ul>
        {rest.length > 0 && (
          <details className="mt-3 rounded-xl bg-neu p-3 shadow-neu-sm">
            <summary className="cursor-pointer text-xs font-bold text-slate-600">
              ほかの基礎点（{rest.length} 種類）
            </summary>
            <ul className="mt-2 space-y-2">{rest.map(row)}</ul>
          </details>
        )}
      </div>

      {pickerBase !== null && (
        <SongSearchModal
          musics={musics.filter((m) => m && m.basePoint === pickerBase)}
          aliases={aliases}
          jacketBase={jacketBase}
          title={`基礎点 ${pickerBase} の曲を選択`}
          meta={(m) => `基礎点 ${m.basePoint}`}
          onSelect={(m) => {
            state.pickSong(pickerBase, m.id);
            setPickerBase(null);
          }}
          onClose={() => setPickerBase(null)}
        />
      )}
    </>
  );
}

/** 基礎点1つぶんの要約行。押すとその基礎点を採択する。 */
function BaseRow({
  option,
  song,
  selected,
  onSelect,
}: {
  option: FinalRunBaseOption;
  song: SuggestMusic | undefined;
  selected: boolean;
  onSelect: () => void;
}) {
  const best = option.recommended[0];
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "w-full rounded-xl bg-neu p-3 text-left",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]",
          selected
            ? "shadow-neu-inset ring-2 ring-[color:var(--unit-color)]"
            : "shadow-neu-sm neu-tactile",
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="font-bold text-slate-700">
            基礎点 {option.basePoint}
          </span>
          <span className="flex items-center gap-2 text-xs tabular-nums text-slate-500">
            {selected && (
              <span
                className="rounded px-1.5 py-0.5 font-bold on-unit"
                style={{ backgroundColor: "var(--unit-color)" }}
              >
                選択中
              </span>
            )}
            候補 {option.plans.length} 件
          </span>
        </span>
        <span className="mt-1 block truncate text-xs text-slate-500">
          {song ? `例: ${songLabel(song)}` : "この基礎点の曲が見つかりません"}
        </span>
        <span className="mt-1 block font-mono text-xs tabular-nums text-slate-600">
          ボーナス {best.bonus}% ・ {best.liveBonus}炊き ・ スコア{" "}
          {best.minScore.toLocaleString()}〜{best.maxScore.toLocaleString()}
        </span>
      </button>
    </li>
  );
}
