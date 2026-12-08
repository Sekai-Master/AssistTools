import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { cn } from "../../lib/utils";

/** つまみの直径（px）。目盛りの位置の計算にも使う。 */
const THUMB = 24;

/** 全角の数字を半角に（日本語入力のまま打っても入るように）。 */
const toHalfWidth = (s: string) => s.replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/**
 * PC（マウス・トラックパッドのある端末）向けの「分」の入力。数字を打つ欄と、横に引くスライダーを並べる。
 * スマホ（触るだけの端末）はドラム式の WheelPicker のまま（GaugeInputsPanel が useTouchOnly で切り替える）。
 *
 * ★ 2026-12-08 持ち主「PC での操作性が著しく悪かった。ダイヤルの形式を捨ててもいい」。
 *   ドラムはマウスホイールの 1 目盛りで 1 段しか動かず、30 → 12 に 18 回回す必要があった。段も小さくて押しにくい。
 *   ゲームの残り時間（12:34 など）を見て数字を打つのがいちばん速いので、欄を主にし、スライダーはおおよそを引く用にする
 * - 欄: 数字を打つ（全角も可）。↑↓ で 1 分、Shift＋↑↓ で 5 分。空にすると未設定（fallback の値で計算）。
 *   欄を離れると、値（0〜max の整数）の表示に戻る
 * - スライダー: クリック・ドラッグ。土台はネイティブの range なので、キーボードと読み上げはそのまま効く。
 *   id（ラベルの htmlFor）はこちらに付ける（ドラムと同じく role="slider" で名前が付く）
 * - マウスホイールは奪わない（ページのスクロールのまま）
 */
export function MinuteSlider({
  id,
  value,
  fallback,
  min = 0,
  max,
  unit,
  valueText,
  inputLabel,
  onChange,
  className,
}: {
  /** ラベル（Field の htmlFor）を結ぶ id。スライダーに付く。 */
  id: string;
  value: number | null;
  /** 未設定のときにスライダーの位置と、欄の薄い字（placeholder）に出す値。 */
  fallback: number;
  min?: number;
  max: number;
  /** 欄の横に出す単位（「分」など）。 */
  unit: string;
  /** 読み上げの文（aria-valuetext）。 */
  valueText: string;
  /** 欄の読み上げの名前。 */
  inputLabel: string;
  /** null は未設定（欄を空にした）。 */
  onChange: (v: number | null) => void;
  className?: string;
}) {
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v)));
  const shown = clamp(value ?? fallback);
  /** 打っている途中の文字（欄にフォーカスがある間だけ使う）。null なら値から作る。 */
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value == null ? "" : String(clamp(value)));

  const onType = (raw: string) => {
    setDraft(raw);
    const s = toHalfWidth(raw).trim();
    if (s === "") {
      onChange(null);
      return;
    }
    const n = Number(s);
    if (Number.isFinite(n) && n >= 0) onChange(clamp(n));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const step = (e.shiftKey ? 5 : 1) * (e.key === "ArrowUp" ? 1 : -1);
    const next = clamp(shown + step);
    setDraft(String(next));
    onChange(next);
  };

  const ticks: number[] = [];
  for (let v = min; v <= max; v += 10) ticks.push(v);
  if (ticks[ticks.length - 1] !== max) ticks.push(max);
  const at = (v: number) => `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${(v - min) / (max - min)})`;

  return (
    <div className={cn("flex items-center gap-3 pb-4", className)}>
      <div className="flex shrink-0 items-center gap-2">
        <input
          type="text"
          inputMode="numeric"
          value={text}
          placeholder={String(fallback)}
          aria-label={inputLabel}
          onFocus={() => setDraft(text)}
          onBlur={() => setDraft(null)}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={onKeyDown}
          className={cn(
            "w-16 rounded-lg bg-neu px-2 py-2.5 text-center font-num text-slate-800 tabular-nums shadow-neu-inset",
            "outline-none border-2 border-transparent transition-colors placeholder:text-slate-400",
            "focus-visible:border-[color:color-mix(in_srgb,var(--unit-color)_62%,var(--neu-ink))]",
          )}
        />
        <span className="text-slate-500">{unit}</span>
      </div>
      <div className="relative min-w-40 max-w-72 flex-1">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={1}
          value={shown}
          aria-valuetext={valueText}
          style={{ "--fill": at(shown) } as CSSProperties}
          onChange={(e) => {
            setDraft(null);
            onChange(clamp(Number(e.target.value)));
          }}
          className={cn(
            "block h-11 w-full cursor-pointer appearance-none bg-transparent outline-none",
            // 溝（へこみ）。0 からつまみまでをユニットの色で薄く塗る（--fill はつまみの中心）
            "[&::-webkit-slider-runnable-track]:h-2.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:shadow-neu-inset [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,color-mix(in_srgb,var(--unit-color)_50%,var(--neu-base))_var(--fill),var(--neu-base)_var(--fill))]",
            "[&::-moz-range-track]:h-2.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:shadow-neu-inset [&::-moz-range-track]:bg-[linear-gradient(to_right,color-mix(in_srgb,var(--unit-color)_50%,var(--neu-base))_var(--fill),var(--neu-base)_var(--fill))]",
            // つまみ（浮き出し）。真ん中にユニットの色の芯
            "[&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[radial-gradient(circle,var(--unit-color)_0_4px,var(--neu-base)_5px)] [&::-webkit-slider-thumb]:shadow-neu-sm",
            "[&::-moz-range-thumb]:h-6 [&::-moz-range-thumb]:w-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[radial-gradient(circle,var(--unit-color)_0_4px,var(--neu-base)_5px)] [&::-moz-range-thumb]:shadow-neu-sm",
            "focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-[color:var(--unit-color)]",
            "focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-[color:var(--unit-color)]",
          )}
        />
        {/* 目盛り（10 分ごと） */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full -mt-1.5 h-4 font-num text-xs text-slate-400 tabular-nums">
          {ticks.map((v) => (
            <span key={v} className="absolute -translate-x-1/2" style={{ left: at(v) }}>
              {v}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
