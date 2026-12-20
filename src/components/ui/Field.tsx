import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * ラベル＋コントロールの1行。ツール全体でラベルの見た目と間隔を統一する。
 * hint は補足文（小さいグレー）。info はラベルの右に置く「i」（InfoTip。押したときだけ補足を出す）。
 */
export function Field({
  label,
  htmlFor,
  hint,
  info,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  info?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const labelEl = (
    <label
      htmlFor={htmlFor}
      className="block text-sm font-bold text-slate-600 border-l-4 pl-2"
      style={{ borderColor: "var(--unit-color)" }}
    >
      {label}
    </label>
  );
  return (
    <div className={cn("space-y-2", className)}>
      {/* i の吹き出しは行の幅いっぱいに出す（InfoTip の約束）。 */}
      {info ? <div className="relative flex items-center gap-2">{labelEl}{info}</div> : labelEl}
      {children}
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
