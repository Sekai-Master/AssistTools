import { useState } from "react";
import { NeuButton } from "../../../../components/ui/NeuButton";
import { OTHER_WAYS_HEAD as HEAD } from "./planOrdering";
import type { AltView } from "./planView";

/**
 * 「すべて見る」で並べる上限。編成で合わせる候補は残りが大きいと数千件になり、
 * 全部を描くとスマホで固まる（旧モーダルの上限と同じ値。破壊者 HIGH-2）。
 */
const MAX_ROWS = 120;

export interface OtherWay {
  key: string;
  view: AltView;
  onPick: () => void;
}

/** 「ほかのやり方」。答えたやり方の候補（どちらでもよいなら両方のやり方の候補）を、選ぶボタン付きで並べる。 */
export function OtherWays({ ways }: { ways: OtherWay[] }) {
  const [all, setAll] = useState(false);
  if (ways.length === 0) return null;
  const shown = ways.slice(0, all ? MAX_ROWS : HEAD);
  const more = Math.min(ways.length, MAX_ROWS);
  return (
    <details className="mt-4 rounded-xl border border-slate-300">
      <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-700">ほかのやり方</summary>
      <ul className="border-t border-slate-300 px-4">
        {shown.map((w) => (
          <li key={w.key} className="flex items-center gap-3 border-b border-slate-300 py-3 last:border-b-0">
            <div className="min-w-0 flex-1">
              {/* 断片は inline-block: 入る限り 1 つの断片を同じ行に保ち、1 行より長い曲名だけを中で折る */}
              <p className="text-sm font-bold text-slate-700">
                {w.view.title.map((t, i) => (
                  <span key={i} className="inline-block max-w-full [overflow-wrap:anywhere] [word-break:auto-phrase]">
                    {t}
                  </span>
                ))}
              </p>
              <p className="mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums text-slate-500">
                {w.view.meta.map((m, i) => (
                  <span key={i} className="whitespace-nowrap">
                    {m}
                  </span>
                ))}
              </p>
            </div>
            <NeuButton className="shrink-0" aria-label={`選ぶ: ${w.view.title.join("")}`} onClick={w.onPick}>
              選ぶ
            </NeuButton>
          </li>
        ))}
      </ul>
      {!all && ways.length > HEAD && (
        <button
          type="button"
          className="hit-44 mx-4 mb-3 text-sm font-bold"
          style={{ color: "var(--unit-text)" }}
          onClick={() => setAll(true)}
        >
          {ways.length > MAX_ROWS ? `上位 ${more} 件を見る` : `すべて見る（${ways.length}件）`}
        </button>
      )}
    </details>
  );
}
