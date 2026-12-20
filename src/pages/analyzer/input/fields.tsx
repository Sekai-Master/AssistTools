import { Field } from "../../../components/ui/Field";
import { NeuInput } from "../../../components/ui/NeuInput";
import { Switch } from "../../../components/ui/Switch";
import { InfoTip } from "../../../components/ui/InfoTip";
import { cn } from "../../../lib/utils";
import { completeTargetSuffix, parseAmount } from "../lib/inputParsing";
import { calculateUnitBasePt } from "../lib/mySekai";
import type { AnalyzerAnswers } from "./answerStorage";

/**
 * 入力画面の欄のまとまり。初回の入力画面と、2 回目以降の一覧から開く窓で同じものを使う
 * （同じ欄を 2 か所で組まない。id もここだけで付ける）。
 * 補足は画面に直置きせず、ラベルの横の i に入れる（文は元の画面の補足のまま。2026-12-20 Nori）。
 */

export type Patch = (p: Partial<AnalyzerAnswers>) => void;

interface FieldsProps {
  answers: AnalyzerAnswers;
  patch: Patch;
}

export const INFO = {
  target: "下の桁だけ入力すると上の桁を自動補完（例: 311005 → 128,311,005）",
  bonus: "編成を登録してあれば自動で入ります",
  mySekai: "マイセカイの採取でポイントを稼ぐ分を計算に入れます。総合力はこの計算にだけ使います",
  maxScore: "調整・ラストプレイで狙えるスコアの上限。空欄で既定値（内部上限 3,000,000）",
} as const;

/** 現在ポイント・目標ポイント。目標は下の桁だけ打てば、欄を離れたときに上の桁を補う。 */
export function PointsFields({ answers, patch, onCurrentChange }: FieldsProps & { onCurrentChange?: () => void }) {
  const handleTargetBlur = () => {
    const completed = completeTargetSuffix(answers.current, answers.target);
    if (completed !== null) patch({ target: completed });
  };
  return (
    <>
      <Field label="現在ポイント" htmlFor="pa-current">
        <NeuInput
          id="pa-current"
          inputMode="numeric"
          value={answers.current}
          onChange={(e) => {
            patch({ current: e.target.value });
            onCurrentChange?.();
          }}
          placeholder="例: 12,345,678"
        />
      </Field>
      <Field label="目標ポイント" htmlFor="pa-target" info={<InfoTip label="目標ポイントの補足">{INFO.target}</InfoTip>}>
        <NeuInput
          id="pa-target"
          inputMode="numeric"
          value={answers.target}
          onChange={(e) => patch({ target: e.target.value })}
          onBlur={handleTargetBlur}
          placeholder="例: 13,000,000"
        />
      </Field>
    </>
  );
}

export function BonusField({ answers, patch }: FieldsProps) {
  return (
    <Field
      label="イベントボーナス (%)"
      htmlFor="pa-bonus"
      info={<InfoTip label="イベントボーナスの補足">{INFO.bonus}</InfoTip>}
    >
      <NeuInput
        id="pa-bonus"
        inputMode="decimal"
        value={answers.bonus}
        onChange={(e) => patch({ bonus: e.target.value })}
        placeholder="例: 250.5"
      />
    </Field>
  );
}

export function MaxScoreField({ answers, patch }: FieldsProps) {
  return (
    <Field
      label="スコア上限（詳細設定）"
      htmlFor="pa-max-score"
      info={<InfoTip label="スコア上限の補足">{INFO.maxScore}</InfoTip>}
    >
      <NeuInput
        id="pa-max-score"
        inputMode="numeric"
        value={answers.maxScore}
        onChange={(e) => patch({ maxScore: e.target.value })}
        placeholder="既定 1,100,000"
      />
    </Field>
  );
}

function OptionCard({ checked, label, onSelect }: { checked: boolean; label: string; onSelect: () => void }) {
  return (
    <label
      className={cn(
        "neu-raised flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-4 py-3",
        checked ? "ring-2 ring-[color:var(--unit-color)]" : "neu-tactile"
      )}
    >
      <input
        type="radio"
        name="pa-mysekai"
        checked={checked}
        onChange={onSelect}
        className="h-5 w-5 shrink-0 accent-[color:var(--unit-color)]"
      />
      <span className="text-base font-bold text-slate-700">{label}</span>
    </label>
  );
}

/**
 * マイセカイの窓の中身。「使う（β）」のときだけ総合力とブーストの切替を出す（ほかの分岐は作らない。Nori）。
 * 総合力はマイセカイの単価の計算にだけ使う（calculateUnitBasePt。曲のライブには使わない）。
 */
export function MySekaiFields({ answers, patch }: FieldsProps) {
  const unit = calculateUnitBasePt(parseAmount(answers.talent), parseAmount(answers.bonus, true), answers.boost);
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="マイセカイ" className="space-y-3">
        <OptionCard checked={!answers.useMySekai} label="使わない" onSelect={() => patch({ useMySekai: false })} />
        <OptionCard checked={answers.useMySekai} label="使う（β）" onSelect={() => patch({ useMySekai: true })} />
      </div>
      {answers.useMySekai && (
        <div className="space-y-4 border-t border-slate-300 pt-4">
          <Field label="総合力" htmlFor="pa-talent">
            <NeuInput
              id="pa-talent"
              inputMode="numeric"
              value={answers.talent}
              onChange={(e) => patch({ talent: e.target.value })}
              placeholder="例: 350,000"
            />
          </Field>
          <div className="relative flex items-center gap-2">
            <Switch
              checked={answers.boost}
              onChange={(v) => patch({ boost: v })}
              label={
                <>
                  ブースト（オレンジのゲージ）で<span className="whitespace-nowrap">採る（約5倍）</span>
                </>
              }
            />
            <InfoTip label="ブーストの補足">
              {/* #327 で画面に出していた説明。中身は変えずに i の中へ移した（2026-12-20） */}
              {answers.boost ? (
                <>
                  <span className="block">
                    {"ブースト（オレンジのゲージ）で採る前提で計算します。マイセカイパスの人は、ふだんからこの状態です。"}
                  </span>
                  <span className="mt-2 block">
                    {"マイセカイパスがない場合は、ライブボーナスなどでスタミナを回復してブーストにしてから採取してください。青のゲージのまま採ると、ここの計算より大幅に少なくなります。"}
                  </span>
                </>
              ) : (
                "通常（青のゲージ）で採る前提で計算します。ブーストにしてから採ると、獲得ポイントは約5倍になります。"
              )}
            </InfoTip>
          </div>
          <p className="text-sm text-slate-500">
            マイセカイ単価（自動算出）:{" "}
            <span className="font-num font-bold" style={{ color: "var(--unit-text)" }}>
              {unit} Pt/個
            </span>
          </p>
        </div>
      )}
    </div>
  );
}
