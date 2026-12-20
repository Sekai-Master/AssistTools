import { forwardRef, type ReactNode } from "react";
import { formatApproxMinutes } from "../../lib/planDuration";
import { bonusLabel, METHOD_LABEL, type PlanView, type PlayView, type SongView } from "./planView";

const METHOD_CLASS: Record<PlayView["method"], string> = {
  stop: "text-amber-600",
  idle: "text-teal-600",
};

function SongName({ song, big }: { song: SongView; big?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span className={big ? "text-lg font-bold text-slate-700" : "font-bold text-slate-700"}>{song.title}</span>
      {song.sec !== undefined && (
        <span className="whitespace-nowrap font-num text-sm text-slate-500">{song.sec}秒</span>
      )}
    </span>
  );
}

function Play({ play }: { play: PlayView }) {
  return (
    <li className="neu-inset space-y-2 rounded-xl p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {play.ord && (
          <span className="whitespace-nowrap rounded-lg bg-slate-200 px-2 text-xs font-bold text-slate-600">
            {play.ord}
          </span>
        )}
        {play.song && <SongName song={play.song} />}
        <span
          className={play.bonus === undefined ? "whitespace-nowrap font-bold text-slate-600" : "whitespace-nowrap font-bold"}
          style={play.bonus === undefined ? undefined : { color: "var(--unit-text)" }}
        >
          {bonusLabel(play.bonus)}
        </span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="whitespace-nowrap text-xs text-slate-500">目標スコア</span>
        <span className="whitespace-nowrap font-num text-lg font-bold tabular-nums text-slate-700">
          {play.minScore.toLocaleString()}〜{play.maxScore.toLocaleString()}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 text-sm text-slate-600">
        <span className="whitespace-nowrap">{play.liveBonus}炊き</span>
        <span className={`whitespace-nowrap ${METHOD_CLASS[play.method]}`}>{METHOD_LABEL[play.method]}</span>
      </div>
    </li>
  );
}

/**
 * Step② の結果の 1 枚「次にやること」。曲・編成・目標スコア・炊き数・やること・回数・所要・使うLB だけを出す。
 * songAction は曲名の横に置く小さな操作（「編成で合わせる」の曲を変えるボタン）。
 */
export const NextPlanCard = forwardRef<HTMLElement, { view: PlanView; songAction?: ReactNode }>(
  function NextPlanCard({ view, songAction }, ref) {
    return (
      <article
        ref={ref}
        aria-label="次にやること"
        className="scroll-mt-24 rounded-xl p-4 ring-2 [--tw-ring-color:var(--unit-color)]"
      >
        <p className="mb-2 text-xs font-bold" style={{ color: "var(--unit-text)" }}>
          次にやること
        </p>
        {(view.song || songAction) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            {view.song && <SongName song={view.song} big />}
            {songAction}
          </div>
        )}
        <ol className="space-y-2">
          {view.plays.map((p, i) => (
            <Play key={i} play={p} />
          ))}
        </ol>
        <ul className="mt-4 flex flex-wrap gap-2 text-sm tabular-nums text-slate-600">
          <li className="whitespace-nowrap rounded-lg bg-slate-200 px-3 py-1">{view.liveCount}回</li>
          {view.durationSec !== undefined && (
            <li className="whitespace-nowrap rounded-lg bg-slate-200 px-3 py-1">
              {formatApproxMinutes(view.durationSec)}
            </li>
          )}
          <li className="whitespace-nowrap rounded-lg bg-slate-200 px-3 py-1">使うLB {view.lbCost}個</li>
        </ul>
      </article>
    );
  }
);
