import type { Step2Answers } from "./types";

function Choice({ label, sub, onClick }: { label: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="neu-raised neu-tactile flex w-full flex-col gap-1 rounded-xl px-4 py-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]"
    >
      <span className="text-base font-bold text-slate-700">{label}</span>
      <span className="text-sm text-slate-500 [word-break:auto-phrase]">{sub}</span>
    </button>
  );
}

/**
 * Step② の問い。1 問目「今のボーナス値を使いますか？」、使わないときだけ 2 問目「曲は今のままにしますか？」。
 * songTitle は「編成で合わせる」で叩く曲（2 問目の「そのまま」の説明に出す）。
 */
export function StepQuestions({
  answers,
  songTitle,
  onAnswer,
}: {
  answers: Step2Answers;
  songTitle: string;
  onAnswer: (next: Step2Answers) => void;
}) {
  if (answers.bonus === "change") {
    return (
      <div>
        <h3 className="mb-4 text-base font-bold text-slate-700">曲は今のままにしますか？</h3>
        <div className="space-y-3">
          <Choice label="そのまま" sub={`${songTitle}のまま合わせます`} onClick={() => onAnswer({ bonus: "change", song: "keep" })} />
          <Choice label="どちらでもよい" sub="短く済む方で合わせます" onClick={() => onAnswer({ bonus: "change", song: "either" })} />
        </div>
        <button
          type="button"
          className="hit-44 mt-4 text-sm font-bold"
          style={{ color: "var(--unit-text)" }}
          onClick={() => onAnswer({ bonus: null, song: null })}
        >
          戻る
        </button>
      </div>
    );
  }
  return (
    <div>
      <h3 className="mb-4 text-base font-bold text-slate-700">今のボーナス値を使いますか？</h3>
      <div className="space-y-3">
        <Choice label="使う" sub="今の編成のまま、曲で合わせます" onClick={() => onAnswer({ bonus: "use", song: null })} />
        <Choice label="使わない" sub="ボーナスを組み替えて合わせます" onClick={() => onAnswer({ bonus: "change", song: null })} />
      </div>
    </div>
  );
}
