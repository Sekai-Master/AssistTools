import type { CalculationResultV6 } from "../lib/calculator";
import { finalRunHintSentence, isFinalRunOnlyFailure } from "../lib/finalRunHint";
import type { FinalRunHintState } from "../useFinalRunHint";

/**
 * 「目標ちょうどに着地できない」ときの警告（PointAnalyzer.tsx から切り出し、v1.37.0 で
 * ラストプレイ「曲は問わない」の文を足した）。着地しているときは何も出さない。
 */
export function VerifyAlert({
  result,
  anySong,
  finalRunHint = null,
}: {
  result: CalculationResultV6;
  /** ラストプレイを「曲は問わない」で計算したか。組めないときの言い方だけが変わる。 */
  anySong: boolean;
  /** ラストプレイ「希望Ptを稼ぐ」で組めないときの、何を変えれば組めるかの案内（useFinalRunHint）。 */
  finalRunHint?: FinalRunHintState | null;
}) {
  if (result.isVerified) return null;
  const detail = detailOf(result, anySong, finalRunHint);
  return (
    <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
      <p className="font-bold">この条件では目標ちょうどに着地できません</p>
      {/* 文節で折る（390px で「スコア上／限」と語の途中で折れた。NgPanels と同じ） */}
      {detail !== null && <p className="mt-1 text-xs [word-break:auto-phrase]">{detail}</p>}
    </div>
  );
}

/** 2 行目の文。案内を探している間は出さない（null）。 */
function detailOf(
  result: CalculationResultV6,
  anySong: boolean,
  finalRunHint: FinalRunHintState | null
): string | null {
  // ★ Step② は組めたがラストプレイの 1 回で希望 Pt を取れないとき（外部の監査 D-C3）は、
  //   Step② を見ても直らないので、見直す場所を Step③ に向ける。
  if (!isFinalRunOnlyFailure(result)) {
    return "Step②の案内（もう一方のモードで組めるか）を確認するか、目標ポイントやボーナスを見直して再計算してください。";
  }
  if (finalRunHint?.status === "searching") return null;
  // 「希望Ptを稼ぐ」なら、何を変えれば組めるかを数字で出す（2026-12-20）
  if (finalRunHint?.status === "done" && finalRunHint.hint) {
    return finalRunHintSentence(finalRunHint.hint, result.finalRunPt, anySong);
  }
  // 案内が無いとき（スコア0でクリア、または案内の探索と計算の条件がずれたとき）は前の文。
  // 曲は問わないは全部の基礎点を探したので「楽曲を見直して」とは書かない。
  return anySong
    ? "Step③のラストプレイで、どの基礎点の曲でもこの Pt をちょうど取れる組がありません。希望ポイントを見直すか、ボーナスやスコア上限（詳細設定）を見直して再計算してください。"
    : "Step③のラストプレイで、この Pt をちょうど取れる組がありません。希望ポイントか楽曲を見直して再計算してください。";
}
