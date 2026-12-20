import { useState, type ReactNode } from "react";
import { Panel } from "../../../components/ui/Panel";
import { ActionButton } from "../../../components/ui/ActionButton";
import { InfoTip } from "../../../components/ui/InfoTip";
import { ProfileBar, SaveToProfile } from "../../../components/ui/ProfileBar";
import type { Profile } from "../../../lib/profiles";
import { numOrUndef } from "../../../lib/num";
import type { AnalyzerAnswers } from "./answerStorage";
import { bonusSummary, detailSummary, formatIntAnswer, lastPlaySummary, mySekaiSummary } from "./answers";
import { BottomSheet } from "./BottomSheet";
import { BonusField, INFO, MaxScoreField, MySekaiFields, PointsFields, type Patch } from "./fields";
import { FOCUS_ID } from "./focusIds";

type SheetName = "points" | "bonus" | "mysekai" | "detail";

const SHEET_TITLE: Record<SheetName, string> = {
  points: "ポイント",
  bonus: "イベントボーナス",
  mysekai: "マイセカイ",
  detail: "詳細",
};

/** 一覧の行の触り心地（トップの分類の行と同じ。平らに置き、触ったときだけ浮かせ、押すと沈む）。 */
const ROW_TOUCH = "hover:shadow-neu-sm active:shadow-neu-inset motion-safe:transition-shadow motion-safe:duration-150";

const CHEVRON = (
  <span aria-hidden data-icon="chevron_right" className="material-icons shrink-0 text-slate-500" />
);

/** 初回の「やり方の設定」の 1 行。押すと窓が開く。i は行のボタンの外（兄弟）に置き、押す範囲を重ねない。 */
function SettingRow({ label, value, info, onOpen }: { label: string; value: string; info?: ReactNode; onOpen: () => void }) {
  return (
    <div className="relative flex min-h-12 items-center gap-2">
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-label={`${label}: ${value}`}
        className={`absolute inset-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)] ${ROW_TOUCH}`}
      />
      <span aria-hidden className="pointer-events-none relative pl-2 text-sm font-bold text-slate-600">
        {label}
      </span>
      {info}
      <span aria-hidden className="pointer-events-none relative ml-auto flex items-center gap-1 pr-1 text-sm text-slate-600">
        {value}
        {CHEVRON}
      </span>
    </div>
  );
}

/** 2 回目以降の答えの一覧の 1 行。押すとその項目だけ直せる。 */
function AnswerRow({
  id,
  label,
  onClick,
  numeric,
  dialog = true,
  children,
}: {
  id?: string;
  label: string;
  onClick: () => void;
  numeric?: boolean;
  /** 窓を開く行か（ラストプレイは質問の画面へ移る） */
  dialog?: boolean;
  children: ReactNode;
}) {
  return (
    <li>
      <button
        id={id}
        type="button"
        onClick={onClick}
        aria-haspopup={dialog ? "dialog" : undefined}
        className={`flex min-h-16 w-full items-center gap-3 rounded-xl px-4 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)] ${ROW_TOUCH}`}
      >
        <span className="min-w-0 flex-1">
          <span
            className="block border-l-4 pl-2 text-xs font-bold text-slate-500"
            style={{ borderColor: "var(--unit-color)" }}
          >
            {label}
          </span>
          <span className={`mt-1 block text-base font-bold text-slate-700 ${numeric ? "font-num" : ""}`}>{children}</span>
        </span>
        {CHEVRON}
      </button>
    </li>
  );
}

export interface AnalyzerFormProps {
  /** input = 初回の入力画面、list = 2 回目以降（計算のあと）の答えの一覧 */
  view: "input" | "list";
  answers: AnalyzerAnswers;
  patch: Patch;
  /** 一覧の現在ポイントを薄い字にするか（前回の値のまま、まだ触っていない） */
  currentStale: boolean;
  /** 現在ポイントを触った・確かめた（薄い字をやめる） */
  onCurrentChecked: () => void;
  loading: boolean;
  error: string | null;
  onStart: () => void;
  onRedo: () => void;
  onEditLastPlay: () => void;
  applyProfile: (p: Profile) => void;
}

/**
 * ポイント調整アナライザーの入力画面（2026-12-20、Nori 承認の試作 V5）。
 * 数字は 3 つだけ（現在・目標・イベントボーナス）。やり方の設定（マイセカイ・詳細）は 1 行の要約で、押すと窓。
 * ラストプレイは「シミュレーション開始」のあとの質問の画面で聞く（LastPlayQuestion）。
 * 計算したあとは答えの一覧になり、行を押すとその項目だけ直せる。
 */
export function AnalyzerForm({
  view,
  answers,
  patch,
  currentStale,
  onCurrentChecked,
  loading,
  error,
  onStart,
  onRedo,
  onEditLastPlay,
  applyProfile,
}: AnalyzerFormProps) {
  const [sheet, setSheet] = useState<SheetName | null>(null);
  // 編成への保存は、その値を打っている場所の隣に置く（ProfileBar.tsx の約束）
  const saveToProfile = (
    <SaveToProfile collect={() => ({ power: numOrUndef(answers.talent), bonus: numOrUndef(answers.bonus) })} />
  );

  const start = (
    <ActionButton id={FOCUS_ID.start} onClick={onStart} disabled={loading} className="w-full text-base">
      {loading ? "楽曲データ読込中…" : "シミュレーション開始"}
    </ActionButton>
  );
  const errorBox = error && (
    <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
      {error}
    </div>
  );

  return (
    <>
      {view === "input" ? (
        <>
          {/* 総合力とボーナスは他のツールとも共通なので、編成から流し込めるようにする。押されたときだけ反映する。 */}
          <ProfileBar apply={applyProfile} />
          <Panel>
            <div className="space-y-4">
              <PointsFields answers={answers} patch={patch} />
              <BonusField answers={answers} patch={patch} />
              {saveToProfile}
            </div>
          </Panel>
          <Panel title="やり方の設定">
            <div className="divide-y divide-slate-300">
              <SettingRow
                label="マイセカイ"
                value={mySekaiSummary(answers)}
                info={<InfoTip label="マイセカイの補足">{INFO.mySekai}</InfoTip>}
                onOpen={() => setSheet("mysekai")}
              />
              <SettingRow label="詳細" value={detailSummary(answers)} onOpen={() => setSheet("detail")} />
            </div>
          </Panel>
          {start}
          {errorBox}
        </>
      ) : (
        <>
          <section aria-label="前回の答え" className="neu-panel p-2 sm:p-3">
            <ul className="divide-y divide-slate-300">
              <AnswerRow label="ポイント" numeric onClick={() => setSheet("points")}>
                <span className={currentStale ? "font-medium text-slate-500" : undefined}>
                  {formatIntAnswer(answers.current)}
                </span>
                <span aria-hidden className="mx-2 font-normal text-slate-500">
                  →
                </span>
                {formatIntAnswer(answers.target)}
              </AnswerRow>
              <AnswerRow label="イベントボーナス" numeric onClick={() => setSheet("bonus")}>
                {bonusSummary(answers)}
              </AnswerRow>
              <AnswerRow label="マイセカイ" onClick={() => setSheet("mysekai")}>
                {mySekaiSummary(answers)}
              </AnswerRow>
              <AnswerRow id={FOCUS_ID.lastPlayRow} label="ラストプレイ" dialog={false} onClick={onEditLastPlay}>
                {lastPlaySummary(answers)}
              </AnswerRow>
              <AnswerRow label="詳細" onClick={() => setSheet("detail")}>
                {detailSummary(answers)}
              </AnswerRow>
            </ul>
          </section>
          {start}
          {errorBox}
          <div className="text-center">
            {/* 読み上げの名前は Step② の「やり直す」（問いに答え直す）と分ける。見える字は試作どおり */}
            <button
              type="button"
              onClick={onRedo}
              aria-label="答えを消して最初からやり直す"
              className="hit-44 text-sm font-bold text-slate-500 underline underline-offset-4"
            >
              やり直す
            </button>
          </div>
        </>
      )}

      {sheet && (
        <BottomSheet
          title={SHEET_TITLE[sheet]}
          onClose={() => setSheet(null)}
          onDone={sheet === "points" ? onCurrentChecked : undefined}
        >
          <div className="space-y-4">
            {sheet === "points" && <PointsFields answers={answers} patch={patch} onCurrentChange={onCurrentChecked} />}
            {sheet === "bonus" && (
              <>
                <ProfileBar apply={applyProfile} />
                <BonusField answers={answers} patch={patch} />
                {saveToProfile}
              </>
            )}
            {sheet === "mysekai" && <MySekaiFields answers={answers} patch={patch} />}
            {sheet === "detail" && <MaxScoreField answers={answers} patch={patch} />}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
