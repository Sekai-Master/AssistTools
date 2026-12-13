import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { resolveColor } from "../../lib/canvasColor";
import { Panel } from "../../components/ui/Panel";
import { Field } from "../../components/ui/Field";
import { NeuInput } from "../../components/ui/NeuInput";
import { NeuButton } from "../../components/ui/NeuButton";
import { DurationInput } from "../../components/ui/DurationInput";
import { TakiInput } from "../../components/ui/TakiInput";
import { Switch } from "../../components/ui/Switch";
import { Stat } from "./Stat";
import { BlockLength, type BlockLengthPatch } from "./BlockLength";
import { type Segment, mysekaiMemoriOf, simulateTimeline } from "./lib/timeline";
import {
  MYSEKAI_FULL_HARVEST_MEMORI,
  computePlanPoints,
} from "./lib/planPoints";
import { type AutoBlock, planAuto } from "./lib/autoPlan";
import {
  watermark,
  drawPlanCanvas,
  type PlanCanvasData,
} from "./lib/planCanvas";
import { getRefreshConstant } from "./lib/refreshConstant";
import { fmtClock, fmtDuration, parseClock } from "./lib/format";
import { type LiveAssumption, assumptionTag, paceMetaLine } from "./lib/liveAssumption";
import { AssumptionTag } from "./AssumptionTag";
import { RestUntilEndLine } from "./RestUntilEndLine";
import { clockToMs } from "./lib/restUntilEnd";
import { isFitRest, isUntilEnd, resolveFitToEnd } from "./lib/fitToEnd";
import { useEventSchedule } from "./useEventSchedule";
import type { AnalyzerMusic } from "../analyzer/useAnalyzerMusics";

const JACKET_BASE = `${import.meta.env.BASE_URL}MusicDatas/jacket/`;

let seq = 0;
function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return `seg-${seq++}`;
}

interface PointsConfig {
  /** 起点となる現在ポイント */
  startPoints: number;
  /** 基準焚き数での点数時速(pt/時) */
  hourlyRate: number;
  /** 上の時速を出した焚き数 */
  refTaki: number;
  /** マイセカイ1メモリあたりのPt（総合力・ボーナスから算出）。0なら計上しない。 */
  mySekaiUnitPt: number;
}

/** 休憩中オートの前提。設定そのものは AutoPanel が持ち、ここは結果を計算するだけ。 */
export interface AutoRuntimeInput {
  cycleSec: number;
  ptPerPlay: number;
  taki: number;
  dailyCap: number;
  usedToday: number;
}

interface Props {
  /**
   * どのツールとして書き出すか（tools.ts の id）。
   * ★ この部品は「リフレッシュゲージ計算機」と「周回プラン」の2つで共有している。
   *   画像の透かしを既定任せにすると、**片方の画像に他方の名前が入る**。
   */
  toolId: "refresh" | "plan";
  /** ブロック追加に使う現在選択中の曲 */
  selectedSong: AnalyzerMusic | undefined;
  /** 周回ペース較正済みのオーバーヘッド秒 */
  overhead: number;
  /** プラン開始時点のゲージ%（上の「現在のゲージ」を引き継ぐ） */
  startPercent: number;
  /**
   * プラン開始時点で減少タイマーが進んでいる分（0〜30）。
   * 上の「次の回復まで」から作る。0＝たった今プレイを止めた。
   */
  startDecayProgress?: number;
  /** エビ基準の周回ペース(回/時)。画像のメタ表示に使う。 */
  ratePerHour: number;
  /**
   * どちらのライブの想定か（リフレッシュゲージと周回プランが渡す）。渡すと画像の周回ペースの後ろに書き足す。
   */
  live?: LiveAssumption;
  /**
   * 見出しの横に想定の札を出す（周回プラン）。リフレッシュゲージは上の「この曲で走ると」に札があるので出さない。
   */
  liveTag?: boolean;
  /** 指定すると各プレイに焚き数を持たせ、累積到達ポイントも計算・表示する（全部入り） */
  points?: PointsConfig;
  /** 指定すると休憩ブロックに「オートを回す」を出せる（周回プランのみ） */
  auto?: AutoRuntimeInput;
  /**
   * 合計の下に「イベ乙までに、あと合計何分休めば 100% ちょうど」を、タイムラインの終わりから出す（周回プラン）。
   * リフレッシュゲージは上の「この曲で走ると」に「いま」からの同じ行があるので出さない。
   */
  restUntilEnd?: boolean;
  /** タイムライン本体（親が保持＝保存/呼び出し対象）。 */
  segments: Segment[];
  setSegments: Dispatch<SetStateAction<Segment[]>>;
  /** 開始時刻 "HH:MM"（親が保持）。 */
  startTime: string;
  setStartTime: Dispatch<SetStateAction<string>>;
}

/**
 * 周回プランのタイムライン。プレイ(時間指定)/休憩/マイセカイを積み、各時点の時刻とゲージを表示。
 * points 指定時はプレイに焚き数を持たせ、累積到達ポイントも並走で計算する。
 */
export function PlanTimeline({
  toolId,
  selectedSong,
  overhead,
  startPercent,
  startDecayProgress = 0,
  ratePerHour,
  live,
  liveTag = false,
  points,
  auto,
  restUntilEnd = false,
  segments,
  setSegments,
  startTime,
  setStartTime,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const startMOD = parseClock(startTime);
  /**
   * 開始時刻の日付を決める基準の時刻（イベ乙までの行に使う）。タイムラインの時刻は開始時刻の日を起点に数えるので、
   * 基準は開いたときと開始時刻を打ち直したときだけ取り、時間が過ぎても取り直さない
   * （刻々の「いま」で決めると、21:00 開始が 22:01 に翌日へ飛ぶ）。
   */
  const [startRefAt, setStartRefAt] = useState(() => Date.now());
  const startAt = startMOD === null ? null : clockToMs(startMOD, startRefAt);
  /**
   * 休憩の「自動」と最後の稼働の「イベ乙まで」（lib/fitToEnd.ts）。使っているときだけイベ乙の時刻を読む（EventEndProbe）。
   * 長さを入れた写しを積む。行に渡す segment も写し（決め方の印はそのまま。書き戻しは id で元へ）。
   */
  const lastIndex = segments.length - 1;
  const usesFit = segments.some(isFitRest) || isUntilEnd(segments, lastIndex);
  const [eventEndMs, setEventEndMs] = useState<number | null>(null);
  const fit = useMemo(
    () =>
      resolveFitToEnd(segments, {
        startPercent,
        overheadSec: overhead,
        startDecayProgress,
        minutesToEnd:
          // 集計は 20:59:59。分に切り捨て、終わりの時刻を 20:59 と出す（21:00 に繰り上げない）
          usesFit && eventEndMs != null && startAt !== null ? Math.floor((eventEndMs - startAt) / 60_000) : null,
      }),
    [segments, startPercent, overhead, startDecayProgress, usesFit, eventEndMs, startAt],
  );
  const result = useMemo(
    () => simulateTimeline(fit.segments, startPercent, overhead, startDecayProgress),
    [fit.segments, startPercent, overhead, startDecayProgress],
  );
  /** 自動の休憩・イベ乙までの稼働の長さを「—」にするか。 */
  const autoUnsolved = fit.status !== "solved";
  const endUnsolved = fit.status === "noEnd" || fit.status === "past";

  /**
   * 休憩に積んだオート。**ゲージには効かない**ので timeline とは別に計算する
   * （オートはゲージが増えない種別＝休憩の価値を損なわない）。
   */
  const autoPlan = useMemo(() => {
    if (!auto || !points) return null;
    const blocks: AutoBlock[] = [];
    result.points.forEach((pt, i) => {
      const seg = pt.segment;
      if (seg.kind !== "rest" || !seg.auto) return;
      blocks.push({
        index: i,
        startMinute: pt.startMinute,
        // ゲージで決める休憩は逆算した分（seg.minutes は時間で決めていたときの値）
        restMinutes: pt.minutes,
        requested: seg.auto.plays ?? null,
      });
    });
    if (blocks.length === 0) return null;
    return planAuto(blocks, { ...auto, startMinuteOfDay: startMOD });
  }, [auto, points, result, startMOD]);

  const autoPointsByIndex = useMemo(() => {
    if (!autoPlan) return undefined;
    return new Map([...autoPlan.byIndex].map(([i, b]) => [i, b.points]));
  }, [autoPlan]);

  // points指定時: 各ブロックの獲得pt・累積到達ptを並走計算（計算は lib/planPoints）。
  const pointRows = useMemo(
    () => (points ? computePlanPoints(result, points, autoPointsByIndex) : null),
    [points, result, autoPointsByIndex],
  );

  const finalPoints =
    pointRows && pointRows.length
      ? pointRows[pointRows.length - 1].cumulative
      : (points?.startPoints ?? 0);
  const gainedPoints = finalPoints - (points?.startPoints ?? 0);

  const canAddPlay = !!selectedSong && selectedSong.musicTime > 0;

  const addPlay = (minutes: number) => {
    if (!canAddPlay || !selectedSong) return;
    setSegments((s) => [
      ...s,
      {
        id: newId(),
        kind: "play",
        songId: selectedSong.id,
        title: selectedSong.title,
        jacketLink: selectedSong.jacketLink,
        refreshConstant: getRefreshConstant(
          selectedSong.basePoint,
          selectedSong.id,
        ),
        songLengthSec: selectedSong.musicTime,
        minutes,
        taki: points ? points.refTaki : undefined,
      },
    ]);
  };
  const addRest = (minutes: number) =>
    setSegments((s) => [...s, { id: newId(), kind: "rest", minutes }]);
  // 既定は「全回収1回」。実運用で積むのはほぼこれなので、毎回打ち直させない。
  const addMysekai = () =>
    setSegments((s) => [
      ...s,
      {
        id: newId(),
        kind: "mysekai",
        memori: MYSEKAI_FULL_HARVEST_MEMORI,
        minutes: 15,
      },
    ]);
  // 稼働・休憩の時間・ゲージ%の切り替えと値（targetPercent: undefined で時間に戻る）
  const setLength = (id: string, patch: BlockLengthPatch) =>
    setSegments((s) =>
      s.map((g) =>
        g.id === id && (g.kind === "play" || g.kind === "rest") ? { ...g, ...patch } : g,
      ),
    );
  const setPlayTaki = (id: string, taki: number) =>
    setSegments((s) =>
      s.map((g) => (g.id === id && g.kind === "play" ? { ...g, taki } : g)),
    );
  const setRestAuto = (id: string, on: boolean) =>
    setSegments((s) =>
      s.map((g) =>
        g.id === id && g.kind === "rest"
          ? { ...g, auto: on ? (g.auto ?? {}) : undefined }
          : g,
      ),
    );
  const setRestAutoPlays = (id: string, plays: number | undefined) =>
    setSegments((s) =>
      s.map((g) =>
        g.id === id && g.kind === "rest" && g.auto
          ? { ...g, auto: { ...g.auto, plays } }
          : g,
      ),
    );
  const setMysekaiMemori = (id: string, memori: number) =>
    setSegments((s) =>
      s.map((g) =>
        // 旧データのスタミナは残さない（両方あると次に読むときどちらが正か割れる）。
        g.id === id && g.kind === "mysekai"
          ? { ...g, memori, stamina: undefined }
          : g,
      ),
    );
  const setMysekaiMinutes = (id: string, minutes: number) =>
    setSegments((s) =>
      s.map((g) =>
        g.id === id && g.kind === "mysekai" ? { ...g, minutes } : g,
      ),
    );
  const remove = (id: string) =>
    setSegments((s) => s.filter((g) => g.id !== id));
  const move = (id: string, dir: -1 | 1) =>
    setSegments((s) => {
      const i = s.findIndex((g) => g.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= s.length) return s;
      const next = [...s];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const buildCanvasData = (): PlanCanvasData => {
    // ★ ユニット色は light-dark() で書かれていて canvas が読めない。**必ず解決して渡す**
    //   （渡さないと例外も出ないまま本文の黒で描かれる。src/lib/canvasColor.ts）。
    const accent = resolveColor(
      canvasRef.current,
      "var(--unit-color)",
      "#88dd44",
    );
    const gauge = (pct: number) => `ゲージ${pct.toFixed(1)}%`;
    return {
      footer: watermark(toolId),
      heading: points
        ? "リフレッシュゲージ 周回プラン（全部入り）"
        : "リフレッシュゲージ 周回プラン",
      songTitle: points
        ? `到達 ${finalPoints.toLocaleString()} pt`
        : (selectedSong?.title ?? "リフレッシュゲージ"),
      meta: points
        ? [
            `時速 ${points.hourlyRate.toLocaleString()} pt/時（基準焚き${points.refTaki}）・${ratePerHour}回/時${live ? `（${assumptionTag(live)}）` : ""}`,
            `現在 ${points.startPoints.toLocaleString()} pt ・ 開始 ${startTime || "—"} ・ ゲージ ${startPercent}%`,
          ]
        : [
            paceMetaLine(ratePerHour, live),
            `開始 ${startTime || "—"}・ゲージ ${startPercent}%`,
          ],
      rows: result.points.map((pt, i) => {
        const seg = pt.segment;
        const time = `${fmtClock(startMOD, pt.startMinute)} → ${fmtClock(startMOD, pt.endMinute)}`;
        const cum = pointRows ? pointRows[i].cumulative.toLocaleString() : null;
        const gained = pointRows ? pointRows[i].gained : 0;
        if (seg.kind === "play") {
          const warn = pt.wastedPlays >= 1;
          const base =
            `≈${Math.round(pt.plays)}回` +
            (warn ? ` / 約${Math.round(pt.wastedMinutes)}分ムダ` : "");
          return {
            time,
            label: points
              ? `${seg.title}　焚き${seg.taki ?? points.refTaki}　${fmtDuration(pt.minutes)}`
              : `${seg.title}　${fmtDuration(pt.minutes)}`,
            sub: points
              ? `+${gained.toLocaleString()}pt ・ ${gauge(pt.endPercent)} ・ ${base}`
              : base,
            percent: cum ?? `${pt.endPercent.toFixed(1)}%`,
            warn,
            jacket: `${JACKET_BASE}${seg.jacketLink}`,
          };
        }
        if (seg.kind === "mysekai") {
          const memori = mysekaiMemoriOf(seg);
          return {
            time,
            label: `マイセカイ採取　${memori}メモリ　${fmtDuration(seg.minutes)}`,
            sub: points
              ? [
                  gained > 0 ? `+${gained.toLocaleString()}pt` : null,
                  gauge(pt.endPercent),
                ]
                  .filter(Boolean)
                  .join(" ・ ")
              : fmtDuration(seg.minutes),
            percent: cum ?? `${pt.endPercent.toFixed(1)}%`,
            warn: false,
          };
        }
        const restSub =
          pt.endPercent > 0
            ? `次の減少まで${Math.max(0, Math.ceil(30 - pt.decayProgressMin))}分`
            : undefined;
        const autoRow = autoPlan?.byIndex.get(i);
        /**
         * ★ 画像では赤くするだけでは**理由が伝わらない**（受け取った人は
         *   何が足りないのか分からない）。削られた理由を1語で添える。
         */
        const autoNote = autoRow
          ? autoRow.droppedByCap > 0
            ? `上限で${autoRow.droppedByCap}回ぶん回せず`
            : autoRow.droppedByTime > 0
              ? `休憩に入らない${autoRow.droppedByTime}回を除外`
              : null
          : null;
        return {
          time,
          label:
            autoRow && autoRow.plays > 0
              ? `休憩＋オート${autoRow.plays}回　${fmtDuration(pt.minutes)}`
              : `休憩　${fmtDuration(pt.minutes)}`,
          sub: points
            ? [
                gained > 0 ? `+${gained.toLocaleString()}pt` : null,
                autoNote,
                gauge(pt.endPercent),
                // 幅は1行ぶんしかない。削られた理由がある行では、
                // 「次の減少まで」より理由を優先して残す。
                autoNote ? null : restSub,
              ]
                .filter(Boolean)
                .join(" ・ ")
            : restSub,
          percent: cum ?? `${pt.endPercent.toFixed(1)}%`,
          // 回数上限や休憩の尺で削られた休憩は、画像でも目立たせる。
          warn: !!autoRow && (autoRow.droppedByCap > 0 || autoRow.droppedByTime > 0),
        };
      }),
      summary: points
        ? [
            { label: "到達ポイント", value: finalPoints.toLocaleString() },
            { label: "獲得", value: `+${gainedPoints.toLocaleString()}` },
            { label: "総時間", value: fmtDuration(result.totalMinutes) },
            {
              label: "終了時刻",
              value: fmtClock(startMOD, result.totalMinutes),
            },
            {
              label: "終了ゲージ",
              value: `${result.finalPercent.toFixed(1)}%`,
            },
          ]
        : [
            { label: "総時間", value: fmtDuration(result.totalMinutes) },
            {
              label: "終了時刻",
              value: fmtClock(startMOD, result.totalMinutes),
            },
            {
              label: "終了ゲージ",
              value: `${result.finalPercent.toFixed(1)}%`,
            },
            {
              label: "ムダ時間",
              value: fmtDuration(result.totalWastedMinutes),
            },
          ],
      accent,
      rightColW: points ? 150 : undefined,
    };
  };

  const copyImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    await drawPlanCanvas(canvas, buildCanvasData());
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        setNotice("画像をコピーしました。");
      } catch {
        setNotice("コピーに失敗しました（保存をお使いください）。");
      }
    }, "image/png");
  };

  const saveImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    await drawPlanCanvas(canvas, buildCanvasData());
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "refresh-plan.png";
    a.click();
  };

  const title = points
    ? "タイムライン（曲・休憩・マイセカイ・到達pt）"
    : "周回プラン（休憩込み）";
  const showTag = liveTag && live != null;

  return (
    // ★ 札は見出し（h2）の外に置き、見出しの名前は変えない（リフレッシュゲージの「この曲で走ると」と同じ形）。
    //   Panel の title は文字しか受けないので、札を出すときは見出しを Panel と同じ形で手で書く。
    <Panel title={showTag ? undefined : title}>
      {usesFit && <EventEndProbe onChange={setEventEndMs} />}
      {showTag && (
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-base font-bold text-slate-700">{title}</h2>
          <AssumptionTag live={live} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Field label="開始時刻" htmlFor="rg-start" className="!space-y-1">
          <NeuInput
            id="rg-start"
            type="time"
            value={startTime}
            onChange={(e) => {
              setStartTime(e.target.value);
              setStartRefAt(Date.now());
            }}
            className="max-w-32"
          />
        </Field>
        <p className="text-sm text-slate-500">
          開始ゲージ{" "}
          <span className="font-bold" style={{ color: "var(--unit-text)" }}>
            {startPercent}%
          </span>
          {/* ★ 開始時刻を先送りしても、ゲージとタイマーは「いまの値」のまま使う。
              黙って現在値を未来へ持ち込むと、待っているあいだの減少が消える。 */}
          <span className="ml-2 text-xs text-slate-400">
            上の「現在のゲージ」「次の回復まで」を開始時点の値として使います
          </span>
        </p>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs text-slate-500">
          追加する曲:{" "}
          <span className="font-bold text-slate-700">
            {selectedSong ? selectedSong.title : "（上で選択）"}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          <NeuButton
            onClick={() => addPlay(60)}
            disabled={!canAddPlay}
            className="!py-1.5"
          >
            ＋稼働
          </NeuButton>
          <NeuButton onClick={() => addRest(30)} className="!py-1.5">
            ＋休憩
          </NeuButton>
          <NeuButton onClick={addMysekai} className="!py-1.5">
            ＋マイセカイ
          </NeuButton>
          {segments.length > 0 && (
            <NeuButton
              onClick={() => setSegments([])}
              className="!py-1.5 !text-xs"
            >
              クリア
            </NeuButton>
          )}
        </div>
      </div>

      {segments.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          「＋稼働」「＋休憩」「＋マイセカイ」でシフトを積むと、各時点の時刻とゲージが出ます。
          稼働は初期値1時間（各ブロックで調整可）。曲は上の「曲」で選んでから追加してください。
          {points && auto ? "休憩には「オート」を付けられます（オートはゲージを増やさないので、休んだままポイントだけ稼げます）。" : ""}
        </p>
      ) : (
        <>
          <ul className="mt-4 space-y-2">
            {result.points.map((pt, i) => {
              const seg = pt.segment;
              const capped = pt.wastedPlays >= 1;
              const autoRow = autoPlan?.byIndex.get(i);
              // 弾いた理由は「次に効く手」がそれぞれ違うので、まとめず1行ずつ出す。
              const autoWarnings: string[] = [];
              if (autoRow) {
                if (autoRow.droppedByTime > 0) {
                  autoWarnings.push(
                    `この休憩に入るオートは${autoRow.plays + autoRow.droppedByCap}回まで。${autoRow.droppedByTime}回ぶんは時間が足りません（休憩を延ばすか、短い曲に）`,
                  );
                }
                // ★ droppedByCap には 4:00 以降にかけ直せば回せる回も入る。警告は本当に取り戻せない回数で出し、
                //   すぐ下の「かけ直せば+N回」と食い違わせない（PR #312 のレビュー）。
                const lostByCap = autoRow.droppedByCap - autoRow.resumableAfterReset;
                if (lostByCap > 0) {
                  autoWarnings.push(
                    `1日の回数上限で${lostByCap}回は回せません（上限${auto?.dailyCap ?? 0}回・毎日4:00リセット。石でもライボでも増えません）`,
                  );
                }
                if (autoRow.playsOnNextDay > 0) {
                  autoWarnings.push(
                    `4:00をまたぐので、うち${autoRow.playsOnNextDay}回は翌日ぶんの回数を先に食います（前日の残りは消えます）`,
                  );
                }
              }
              /**
               * ★ 上限で止まったオートは 4:00 を過ぎても再開しない（autoPlan.ts）。休憩が 4:00 をまたぐなら
               *   かけ直せば回せるので、回数と Pt の見込みを出す（2026-12-07 Nori 決定）。
               *   計画の回数・合計には入れていない見込みなので、警告（⚠・赤）ではなく案内の色で出す。
               */
              const autoResumeHint =
                autoRow && autoRow.droppedByCap > 0 && autoRow.resumableAfterReset > 0
                  ? `${
                      // 休憩の始めにその日の回数が残っていなければ、オートは止まるのではなく始められない
                      autoRow.plays === 0
                        ? "今日の回数は使い切っています。4:00以降にオートをかければ"
                        : "上限で止まります。4:00以降にオートをかけ直せば"
                    }+${autoRow.resumableAfterReset}回（+約${Math.round(
                      autoRow.resumableAfterReset * Math.max(0, auto?.ptPerPlay ?? 0),
                    ).toLocaleString()}pt）`
                  : null;
              return (
                /**
                 * ★ 狭い画面では**中身を2行目へ折り返す**。
                 *   時刻(96px)・数値(112px)・並べ替え・削除を1行に固定で並べると、
                 *   390px では中身に100px も残らず、曲名や警告が1文字ずつの縦書きに潰れる
                 *   （利用者の半分はモバイル）。order で「時刻・数値・操作」を1行目、
                 *   中身を2行目に落とし、sm 以上では元の横並びに戻す。
                 */
                <li
                  key={seg.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-slate-300 p-3"
                >
                  <div className="order-1 w-24 shrink-0 text-xs leading-tight text-slate-500">
                    {fmtClock(startMOD, pt.startMinute)}
                    <br />↓ {fmtClock(startMOD, pt.endMinute)}
                  </div>

                  <div className="order-3 w-full min-w-0 sm:order-2 sm:w-auto sm:flex-1">
                    {seg.kind === "play" ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span
                          className="material-icons text-base text-slate-500"
                          aria-hidden
                        >
                          music_note
                        </span>
                        <span className="max-w-36 truncate font-bold text-slate-700">
                          {seg.title}
                        </span>
                        <BlockLength
                          seg={seg}
                          minutes={pt.minutes}
                          endPercent={pt.endPercent}
                          isLast={i === lastIndex}
                          unsolved={isUntilEnd(segments, i) && endUnsolved}
                          onChange={(patch) => setLength(seg.id, patch)}
                        />
                        <span className="text-xs text-slate-400">
                          ≈{Math.round(pt.plays)}回
                        </span>
                        {points && pointRows && (
                          <>
                            <span className="text-xs text-slate-500">焚き</span>
                            <TakiInput
                              value={seg.taki ?? points.refTaki}
                              onChange={(v) => setPlayTaki(seg.id, v)}
                            />
                            <span
                              className="text-xs font-bold"
                              style={{ color: "var(--unit-text)" }}
                            >
                              +{pointRows[i].gained.toLocaleString()}
                            </span>
                          </>
                        )}
                      </div>
                    ) : seg.kind === "mysekai" ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span
                          className="material-icons text-base text-slate-500"
                          aria-hidden
                        >
                          park
                        </span>
                        <span className="font-bold text-slate-600">
                          マイセカイ
                        </span>
                        <span className="text-xs text-slate-500">メモリ</span>
                        <input
                          inputMode="decimal"
                          value={String(mysekaiMemoriOf(seg))}
                          onChange={(e) =>
                            setMysekaiMemori(
                              seg.id,
                              Math.max(0, Number(e.target.value) || 0),
                            )
                          }
                          className="w-16 rounded-lg bg-neu px-1 py-1 text-center text-slate-800 shadow-neu-inset outline-none"
                          aria-label="メモリ数"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMysekaiMemori(
                              seg.id,
                              MYSEKAI_FULL_HARVEST_MEMORI,
                            )
                          }
                          className="neu-raised neu-tactile rounded-lg px-2 py-1 text-xs text-slate-600"
                        >
                          全回収
                        </button>
                        <span className="text-xs text-slate-400">
                          ≈スタミナ{Math.round(mysekaiMemoriOf(seg) * 5)}
                        </span>
                        <DurationInput
                          value={seg.minutes}
                          onChange={(v) => setMysekaiMinutes(seg.id, v)}
                          step={15}
                        />
                        {points && pointRows && pointRows[i].gained > 0 && (
                          <span
                            className="text-xs font-bold"
                            style={{ color: "var(--unit-text)" }}
                          >
                            +{pointRows[i].gained.toLocaleString()}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span
                          className="material-icons text-base text-slate-500"
                          aria-hidden
                        >
                          bedtime
                        </span>
                        <span className="font-bold text-slate-600">休憩</span>
                        <BlockLength
                          seg={seg}
                          minutes={pt.minutes}
                          endPercent={pt.endPercent}
                          unsolved={isFitRest(seg) && autoUnsolved}
                          onChange={(patch) => setLength(seg.id, patch)}
                        />
                        {points && auto && (
                          <>
                            {/* オートはゲージを増やさないので、休憩の価値を落とさずに点だけ稼げる。 */}
                            <Switch
                              checked={!!seg.auto}
                              onChange={(on) => setRestAuto(seg.id, on)}
                              label="オート"
                              className="text-xs"
                            />
                            {seg.auto && (
                              <>
                                <input
                                  inputMode="numeric"
                                  value={
                                    seg.auto.plays == null
                                      ? ""
                                      : String(seg.auto.plays)
                                  }
                                  onChange={(e) => {
                                    const v = e.target.value.replace(
                                      /[^0-9]/g,
                                      "",
                                    );
                                    setRestAutoPlays(
                                      seg.id,
                                      v === "" ? undefined : Number(v),
                                    );
                                  }}
                                  placeholder="回るだけ"
                                  className="w-20 rounded-lg bg-neu px-1 py-1 text-center text-xs text-slate-800 shadow-neu-inset outline-none"
                                  aria-label="オートの回数"
                                />
                                <span className="text-xs text-slate-400">
                                  回
                                </span>
                                {autoRow && (
                                  <span className="text-xs text-slate-500">
                                    → {autoRow.plays}回
                                  </span>
                                )}
                                {autoRow && autoRow.points > 0 && (
                                  <span
                                    className="text-xs font-bold"
                                    style={{ color: "var(--unit-text)" }}
                                  >
                                    +{autoRow.points.toLocaleString()}
                                  </span>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                    {capped && (
                      <p className="mt-1 text-xs text-rose-600">
                        ⚠ うち約{Math.round(pt.wastedMinutes)}分（
                        {Math.round(pt.wastedPlays)}回）は100%到達後でムダ
                      </p>
                    )}
                    {seg.kind === "rest" && pt.endPercent > 0 && (
                      <p className="mt-1 text-xs text-slate-500">
                        次の減少まであと
                        {Math.max(0, Math.ceil(30 - pt.decayProgressMin))}分
                        <span className="text-slate-400">
                          （累計{Math.round(pt.decayProgressMin)}
                          /30分・繰り越し）
                        </span>
                      </p>
                    )}
                    {autoWarnings.map((w) => (
                      <p key={w} className="mt-1 text-xs text-rose-600">
                        ⚠ {w}
                      </p>
                    ))}
                    {autoResumeHint && (
                      <p className="mt-1 text-xs text-slate-600">{autoResumeHint}</p>
                    )}
                  </div>

                  <div
                    className={`order-2 ml-auto shrink-0 text-right sm:order-3 sm:ml-0 ${points ? "w-28" : "w-20"}`}
                  >
                    {points && pointRows ? (
                      <>
                        <div className="break-all font-bold leading-tight tabular-nums text-slate-700">
                          {pointRows[i].cumulative.toLocaleString()}
                        </div>
                        <div
                          className="text-xs"
                          style={{
                            color:
                              pt.endPercent >= 100
                                ? "var(--color-rose-600)"
                                : "var(--unit-text)",
                          }}
                        >
                          ゲージ{pt.endPercent.toFixed(1)}%
                        </div>
                      </>
                    ) : (
                      <>
                        <div
                          className="font-bold"
                          style={{
                            color:
                              pt.endPercent >= 100
                                ? "var(--color-rose-600)"
                                : "var(--unit-text)",
                          }}
                        >
                          {pt.endPercent.toFixed(1)}%
                        </div>
                        <div className="text-xs text-slate-400">
                          {pt.startPercent.toFixed(1)}%→
                        </div>
                      </>
                    )}
                  </div>

                  <div className="order-2 flex shrink-0 flex-col leading-none sm:order-4">
                    <button
                      type="button"
                      aria-label="上へ"
                      disabled={i === 0}
                      onClick={() => move(seg.id, -1)}
                      className="text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      aria-label="下へ"
                      disabled={i === result.points.length - 1}
                      onClick={() => move(seg.id, 1)}
                      className="text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    >
                      ▼
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label="削除"
                    onClick={() => remove(seg.id)}
                    className="order-2 shrink-0 text-slate-400 hover:text-slate-600 sm:order-5"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>

          {points && (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Stat label="到達ポイント" value={finalPoints.toLocaleString()} />
              <Stat
                label="獲得ポイント"
                value={`+${gainedPoints.toLocaleString()}`}
              />
            </div>
          )}
          {autoPlan && (
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat
                label="オート回数"
                value={`${autoPlan.totalPlays}回`}
                sub={autoPlan.byDay
                  .map((d) => `${d.plays}/${d.cap}`)
                  .join(" ・ ")}
              />
              <Stat
                label="オートのpt"
                value={`+${autoPlan.totalPoints.toLocaleString()}`}
              />
              {/* ★ ライボは**表示だけ**。手動ブロックの消費を数えていないので、
                  ここで「足りる/足りない」を判定すると全体としては嘘になる。 */}
              <Stat
                label="オートで焚くライボ"
                value={`${autoPlan.totalLb}`}
                sub="手動ぶんは含みません"
              />
            </div>
          )}
          {/* ★ 時計が無いと 4:00 リセットのまたぎを判定できない。黙って
              「問題なし」に見せると、翌日ぶんを先に食う罠を見逃す。 */}
          {autoPlan && startMOD === null && (
            <p className="mt-2 text-xs text-rose-600">
              ⚠ 開始時刻が空欄なので、オート回数の 4:00 リセットまたぎは判定していません。
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="総時間" value={fmtDuration(result.totalMinutes)} />
            <Stat
              label="終了時刻"
              value={fmtClock(startMOD, result.totalMinutes)}
            />
            <Stat
              label="終了ゲージ"
              value={`${result.finalPercent.toFixed(1)}%`}
            />
            <Stat
              label="ムダ時間"
              value={fmtDuration(result.totalWastedMinutes)}
              sub={result.totalWasted >= 1 ? "休憩を挟もう" : "無駄なし"}
            />
          </div>
          {/* 終わりの後も上の曲で走る想定。開始時刻が空欄だと終わりの日時が決まらないので出さない */}
          {restUntilEnd && canAddPlay && selectedSong && startAt !== null && result.points.length > 0 && !isUntilEnd(segments, lastIndex) && (
            <RestUntilEndLine
              startPercent={result.finalPercent}
              decayProgressMin={result.points[result.points.length - 1].decayProgressMin}
              refreshConstant={getRefreshConstant(selectedSong.basePoint, selectedSong.id)}
              songLengthSec={selectedSong.musicTime}
              overheadSec={overhead}
              fromMs={startAt + result.totalMinutes * 60_000}
              className="mt-3"
            />
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <NeuButton onClick={copyImage} className="!py-1.5">
              画像をコピー
            </NeuButton>
            <NeuButton onClick={saveImage} className="!py-1.5">
              画像を保存
            </NeuButton>
            {notice && <span className="text-xs text-slate-500">{notice}</span>}
          </div>
          {/* 書き出し専用。display:none だと getComputedStyle が --unit-color を返さない
              ブラウザがあるため、レンダリングは保つ画面外配置にする。 */}
          <canvas
            ref={canvasRef}
            aria-hidden
            className="pointer-events-none absolute -left-[9999px] top-0 h-px w-px"
          />
        </>
      )}
    </Panel>
  );
}

/** イベ乙の時刻を読み直さない長さ（RestUntilEndLine と同じ）。 */
const EVENT_FRESH_MS = 5 * 60_000;

/**
 * イベ乙の時刻（集計の aggregateAt）を親へ渡すだけの見えない部品。休憩の「自動」か最後の稼働の「イベ乙まで」を
 * 使っているときだけ置く（使っていないページで /api/border/current を読まない。Workers の呼び出し枠）。
 * 読み口は RestUntilEndLine と同じ useEventSchedule（開催中ならその回、終わっていれば次の回）。分からなければ null。
 */
function EventEndProbe({ onChange }: { onChange: (ms: number | null) => void }) {
  const [now] = useState(() => Date.now());
  const end = useEventSchedule(now, EVENT_FRESH_MS)?.aggregateAt ?? null;
  useEffect(() => {
    onChange(end);
  }, [end, onChange]);
  return null;
}
