import type { CSSProperties, ReactNode } from "react";
import { unitVars, type UnitKey } from "../../../lib/units";

/** 結果の各ステップの枠。ステップごとにテーマ色(--unit-color)を差し替える。 */
export function StepSection({
  unit,
  title,
  children,
  footerLabel,
  footerValue,
}: {
  unit: UnitKey;
  title: string;
  children: ReactNode;
  footerLabel: string;
  footerValue: number;
}) {
  // ★ --unit-color だけを差し替えると、文字用の色と帯の文字色がページのユニットのまま残る（unitVars の注記）
  const style = unitVars(unit) as CSSProperties;
  return (
    <section style={style} className="neu-panel p-4 sm:p-6">
      <h2
        className="mb-4 inline-flex items-center rounded-lg px-3 py-1.5 text-base font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.32)]"
        style={{ backgroundColor: "var(--unit-color)" }}
      >
        {title}
      </h2>
      {children}
      <div className="mt-4 border-t border-slate-200 pt-2 text-right text-sm text-slate-500">
        {footerLabel}{" "}
        <span className="font-mono font-bold tabular-nums" style={{ color: "var(--unit-text)" }}>
          {footerValue.toLocaleString()} Pt
        </span>
      </div>
    </section>
  );
}
