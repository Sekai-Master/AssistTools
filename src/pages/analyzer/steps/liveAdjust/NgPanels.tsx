import { NeuButton } from "../../../../components/ui/NeuButton";
import type { CalculationResultV6 } from "../../lib/calculator";
import type { MultiLiveAdjustResult } from "../../lib/multiLiveAdjust";
import { isModeAOk, isModeBOk } from "./modeStatus";
import type { Step2Mode } from "./types";

/**
 * Step②（ライブ調整）で、答えた側のやり方では合わせられないときの 1 文。
 * 理由（炊き数の範囲・回数の上限・1 回の最小 Pt）だけを残し、もう片方で合わせられるなら
 * 問いの言葉のボタンを 1 つ出す。判定は modeStatus.ts（footer と共通）に一本化している。
 */

/** もう片方のやり方へ移るボタンの言葉（問いの選択肢と同じ言い方）。 */
const SWITCH_LABEL: Record<Step2Mode, string> = {
  songFixed: "ボーナスを組み替えて合わせる",
  bonusFixed: "今の編成のまま、曲で合わせる",
};

function reasonOf(
  live: CalculationResultV6["liveAdjustment"],
  multi: MultiLiveAdjustResult | undefined,
  mode: Step2Mode
): string {
  const req = `${live.requiredPt.toLocaleString()} Pt`;
  if (mode === "songFixed") return `${req} は、0〜${live.maxLiveBonus}炊きでは合わせられません。`;
  if (multi?.reason === "OVER_CAP") {
    return `合わせるには ${(multi.requiredLiveCount ?? 0).toLocaleString()} 回以上のライブが要り、上限の ${multi.liveCountCap} 回を超えます。`;
  }
  if (multi?.reason === "NO_EXACT") {
    const min = `${multi.minPtPerLive.toLocaleString()} Pt`;
    if (multi.landability === "UNREACHABLE") {
      return live.requiredPt > 0 && multi.minPtPerLive > 0 && live.requiredPt < multi.minPtPerLive
        ? `${req} は、1 回のライブで入る最小の ${min} より少ないため合わせられません。`
        : `${req} は、どの組み合わせでも合わせられません（1 回で入る最小は ${min}）。`;
    }
    return `${req} ちょうどになる組み合わせが見つかりませんでした。`;
  }
  return `${req} は合わせられません。`;
}

/**
 * 答えた側（mode）が組めるなら何も出さない。
 * either（2 問目で「どちらでもよい」）のときは、どちらかで組めれば何も出さず、
 * どちらも組めなければ両方の理由を並べる（移る先が無いのでボタンは出さない）。
 */
export function AdjustmentNgPanels({
  live,
  multi,
  mode,
  either = false,
  onSwitchMode,
}: {
  live: CalculationResultV6["liveAdjustment"];
  multi: MultiLiveAdjustResult | undefined;
  mode: Step2Mode;
  either?: boolean;
  onSwitchMode: (mode: Step2Mode) => void;
}) {
  const aOk = isModeAOk(live);
  const bOk = isModeBOk(live, multi);
  if (either) {
    if (aOk || bOk) return null;
    return (
      <div className="space-y-2 rounded-xl bg-rose-50 p-4 text-sm text-rose-600 [word-break:auto-phrase]">
        <p>{reasonOf(live, multi, "songFixed")}</p>
        <p>{reasonOf(live, multi, "bonusFixed")}</p>
      </div>
    );
  }
  const currentOk = mode === "songFixed" ? aOk : bOk;
  if (currentOk) return null;
  const otherMode: Step2Mode = mode === "songFixed" ? "bonusFixed" : "songFixed";
  const otherOk = mode === "songFixed" ? bOk : aOk;

  return (
    <div className="space-y-3">
      {/* 文節で折る（「上限」を「上／限」で折らない） */}
      <p className="rounded-xl bg-rose-50 p-4 text-sm text-rose-600 [word-break:auto-phrase]">
        {reasonOf(live, multi, mode)}
      </p>
      {otherOk && (
        <NeuButton className="w-full" onClick={() => onSwitchMode(otherMode)}>
          {SWITCH_LABEL[otherMode]}
        </NeuButton>
      )}
    </div>
  );
}
