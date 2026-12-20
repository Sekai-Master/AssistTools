import { Fragment } from "react";
import type { EitherOrder } from "./planOrdering";

const OPTIONS: { value: EitherOrder; label: string }[] = [
  { value: "fast", label: "速い順" },
  { value: "lb", label: "LB の少ない順" },
];

/**
 * 「どちらでもよい」の並べ方。結果の 1 枚より目立たないよう、小さな文字の 2 択にする
 * （選んでいる方だけ濃く太く。区切りは細い縦線 1 本）。見た目は小さく、押せる範囲は hit-44 で縦 44px。
 * 太字にしても幅が変わらないよう nav-steady で太字ぶんの幅を取っておく。
 */
export function OrderSwitch({ value, onChange }: { value: EitherOrder; onChange: (order: EitherOrder) => void }) {
  return (
    <div role="group" aria-label="並べ方" className="mb-2 flex items-center justify-end gap-3 text-xs">
      {OPTIONS.map((o, i) => (
        <Fragment key={o.value}>
          {i > 0 && <span aria-hidden className="h-3 w-px bg-slate-300" />}
          <button
            type="button"
            aria-pressed={value === o.value}
            data-label={o.label}
            className={`hit-44 nav-steady ${value === o.value ? "font-bold text-slate-700" : "text-slate-500"}`}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
