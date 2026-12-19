import type { CalculationResultV6 } from "../lib/calculator";

/**
 * 「目標ちょうどに着地できない」ときの警告（PointAnalyzer.tsx から切り出し、v1.37.0 で
 * ラストプレイ「曲は問わない」の文を足した）。着地しているときは何も出さない。
 */
export function VerifyAlert({
  result,
  anySong,
}: {
  result: CalculationResultV6;
  /** ラストプレイを「曲は問わない」で計算したか。全部の基礎点を探したので「楽曲を見直して」とは書かない。 */
  anySong: boolean;
}) {
  if (result.isVerified) return null;
  // ★ Step② は組めたがラストプレイの 1 回で希望 Pt を取れないとき（外部の監査 D-C3）は、
  //   Step② を見ても直らないので、見直す場所を Step③ に向ける。
  const finalRunOnly =
    result.liveAdjustment.status === "OK" && result.finalRunPt > 0 && result.finalRunPlans.length === 0;
  return (
    <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
      <p className="font-bold">この条件では目標ちょうどに着地できません</p>
      <p className="mt-1 text-xs">
        {!finalRunOnly
          ? "Step②の案内（もう一方のモードで組めるか）を確認するか、目標ポイントやボーナスを見直して再計算してください。"
          : anySong
            ? "Step③のラストプレイで、どの基礎点の曲でもこの Pt をちょうど取れる組がありません。希望ポイントを見直すか、ボーナスやスコア上限（詳細設定）を見直して再計算してください。"
            : "Step③のラストプレイで、この Pt をちょうど取れる組がありません。希望ポイントか楽曲を見直して再計算してください。"}
      </p>
    </div>
  );
}
