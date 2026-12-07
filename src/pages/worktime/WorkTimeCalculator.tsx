import { useMemo, useRef, useState } from "react";
import { resolveColor } from "../../lib/canvasColor";
import { ToolPage } from "../../components/ui/ToolPage";
import { Panel } from "../../components/ui/Panel";
import { Field } from "../../components/ui/Field";
import { NeuInput } from "../../components/ui/NeuInput";
import { NeuButton } from "../../components/ui/NeuButton";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { DurationInput } from "../../components/ui/DurationInput";
import { TakiInput } from "../../components/ui/TakiInput";
import { ProfileBar, SaveToProfile } from "../../components/ui/ProfileBar";
import { ResultBar } from "../../components/ui/ResultBar";
import { RateCalibrator } from "../refresh/RateCalibrator";
import { useAnalyzerMusics } from "../analyzer/useAnalyzerMusics";
import { useGaugeInputs } from "../refresh/useGaugeInputs";
import { GaugeInputsPanel } from "../refresh/GaugeInputsPanel";
import { fmtDuration } from "../refresh/lib/format";
import {
  drawPlanCanvas,
  watermark,
  type PlanCanvasData,
} from "../refresh/lib/planCanvas";
import { Stat } from "../refresh/Stat";
import {
  type WorkParams,
  type WorkSegment,
  computeWork,
  hourlyRateAt,
  minutesForTarget,
} from "./lib/worktime";

const JACKET_BASE = `${import.meta.env.BASE_URL}MusicDatas/jacket/`;

let seq = 0;
const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `w-${seq++}`;

const onlyDigits = (v: string) => v.replace(/[^0-9]/g, "");

export default function WorkTimeCalculator() {
  const { musics, aliases, loading, error: dataError } = useAnalyzerMusics();
  const inputs = useGaugeInputs(musics);
  const { selectedSong, overhead } = inputs;

  const [hourlyRate, setHourlyRate] = useState("500000");
  const [refTaki, setRefTaki] = useState(5);
  const [startLB, setStartLB] = useState("0");
  const [mode, setMode] = useState<"forward" | "reverse">("forward");
  const [segments, setSegments] = useState<WorkSegment[]>([
    { id: newId(), taki: 5, minutes: 60 },
  ]);
  const [targetPt, setTargetPt] = useState("");
  const [revTaki, setRevTaki] = useState(5);

  const params: WorkParams = useMemo(
    () => ({
      hourlyRate: Number(hourlyRate) || 0,
      refTaki,
      songLengthSec: selectedSong?.musicTime || 74.8,
      overheadSec: overhead,
      startingLB: Number(startLB) || 0,
    }),
    [hourlyRate, refTaki, selectedSong, overhead, startLB],
  );

  const result = useMemo(
    () => computeWork(segments, params),
    [segments, params],
  );
  const revMinutes = useMemo(
    () => minutesForTarget(Number(targetPt) || 0, params, revTaki),
    [targetPt, params, revTaki],
  );

  const setTaki = (id: string, taki: number) =>
    setSegments((s) => s.map((g) => (g.id === id ? { ...g, taki } : g)));
  const setMinutes = (id: string, minutes: number) =>
    setSegments((s) => s.map((g) => (g.id === id ? { ...g, minutes } : g)));
  const addSeg = () =>
    setSegments((s) => [...s, { id: newId(), taki: 5, minutes: 60 }]);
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

  const longRun = result.totalMinutes >= 16 * 60;
  const secPerPlay = (selectedSong?.musicTime || 74.8) + overhead;
  const revLB = Math.round(((revMinutes * 60) / secPerPlay) * revTaki);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const buildCanvasData = (): PlanCanvasData => {
    // ★ ユニット色は light-dark() で書かれていて canvas が読めない。**必ず解決して渡す**
    //   （渡さないと例外も出ないまま本文の黒で描かれる。src/lib/canvasColor.ts）。
    const accent = resolveColor(
      canvasRef.current,
      "var(--unit-color)",
      "#88dd44",
    );
    let elapsed = 0;
    let cumulative = 0;
    const rows = result.rows.map((r) => {
      const startMin = elapsed;
      elapsed += r.segment.minutes;
      cumulative += r.points;
      return {
        time: `${fmtDuration(startMin)}〜${fmtDuration(elapsed)}`,
        label: `焚き${r.segment.taki}　${fmtDuration(r.segment.minutes)}`,
        sub: `+${Math.round(r.points).toLocaleString()}pt ・ ライボ${Math.round(r.lb)}`,
        percent: Math.round(cumulative).toLocaleString(),
        warn: false,
        jacket: selectedSong
          ? `${JACKET_BASE}${selectedSong.jacketLink}`
          : undefined,
      };
    });
    return {
      heading: "必要稼働時間計算",
      footer: watermark("worktime"),
      songTitle: `到達 ${result.totalPoints.toLocaleString()} pt`,
      meta: [
        `時速 ${(Number(hourlyRate) || 0).toLocaleString()} pt/時（基準焚き${refTaki}）`,
        `曲 ${selectedSong?.title ?? "エビ"} ・ 所持ライボ ${Number(startLB) || 0}`,
      ],
      rows,
      summary: [
        { label: "到達ポイント", value: result.totalPoints.toLocaleString() },
        { label: "総稼働", value: fmtDuration(result.totalMinutes) },
        { label: "消費ライボ", value: `${result.totalLB}` },
        {
          label: "必要な石",
          value:
            result.requiredCrystals > 0
              ? result.requiredCrystals.toLocaleString()
              : "0",
        },
      ],
      accent,
      rightColW: 150,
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
    a.download = "worktime.png";
    a.click();
  };

  return (
    <ToolPage morphKey="tool:worktime" title="必要稼働時間計算" icon="schedule">
      {dataError && (
        <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
          {dataError}
        </div>
      )}

      <GaugeInputsPanel
        inputs={inputs}
        musics={musics}
        aliases={aliases}
        loading={loading}
        showGauge={false}
      />

      <Panel title="時速・焚き数">
        {/*
          ★ このツールの入口は「点数時速（pt/時）」で、総合力・ボーナス・スキル値は使わない
            （総合力からスコアを起こすのはアナライザーの領分で、叩き方の精度に依存する）。
            編成ごとに変わるのは**時速のほう**なので、プロフィールに時速を持たせて
            ここで受け取る。時速は焚き数に比例するため、**必ず基準焚き数とセット**で扱う。
        */}
        {/* ★ 縦の間は 16px（gap-y-4）。「入力に反映」「取り込む」の押せる範囲（hit-44）は上下に 8px ずつ
            広がるので、PC 幅で 2 行に折り返したとき 8px だと重なった（2026-12-07 の実測で 5px） */}
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-4">
          <ProfileBar
            apply={(p) => {
              if (p.hourlyRate != null) setHourlyRate(String(p.hourlyRate));
              if (p.taki != null) {
                setRefTaki(p.taki);
                setRevTaki(p.taki);
              }
            }}
          />
          <SaveToProfile
            collect={() => ({
              hourlyRate: Number(hourlyRate) || undefined,
              taki: refTaki,
            })}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="点数時速"
            htmlFor="wt-rate"
            hint="この焚き数での実測 pt/時（例: 500000）"
          >
            <div className="flex items-center gap-1">
              <NeuInput
                id="wt-rate"
                inputMode="numeric"
                value={hourlyRate}
                onChange={(e) => setHourlyRate(onlyDigits(e.target.value))}
                className="max-w-44"
              />
              <span className="text-sm text-slate-500">pt/時</span>
            </div>
          </Field>
          <Field label="基準焚き数" hint="上の時速を出した焚き数">
            <TakiInput value={refTaki} onChange={setRefTaki} />
          </Field>
          <Field
            label="所持ライボ"
            htmlFor="wt-lb"
            hint="開始時のライブボーナス数"
          >
            <NeuInput
              id="wt-lb"
              inputMode="numeric"
              value={startLB}
              onChange={(e) => setStartLB(onlyDigits(e.target.value))}
              className="max-w-24"
            />
          </Field>
        </div>

        <RateCalibrator
          hourlyRate={hourlyRate}
          setHourlyRate={setHourlyRate}
          refTaki={refTaki}
          setRefTaki={setRefTaki}
          pace={inputs.rate}
          setPace={inputs.setRate}
        />
      </Panel>

      <SegmentedControl
        options={[
          { value: "forward", label: "順算（→到達pt）" },
          { value: "reverse", label: "逆算（→必要時間）" },
        ]}
        value={mode}
        onChange={setMode}
      />

      {mode === "forward" ? (
        <>
          <Panel title="焚き数 × 稼働時間">
            <ul className="space-y-2">
              {result.rows.map((r, i) => (
                <li
                  key={r.segment.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-300 p-3 text-sm"
                >
                  <span className="text-slate-500">焚き</span>
                  <TakiInput
                    value={r.segment.taki}
                    onChange={(v) => setTaki(r.segment.id, v)}
                  />
                  <DurationInput
                    value={r.segment.minutes}
                    onChange={(v) => setMinutes(r.segment.id, v)}
                  />
                  <span className="text-xs text-slate-400">
                    {Math.round(r.points).toLocaleString()}pt / ライボ
                    {Math.round(r.lb)}
                  </span>
                  {/* ★ 押せる範囲を 44px 四方に（2026-12-07、監査 U-H1）。▲▼ を縦に重ねたままでは、44px を
                      2 つ重ねずに置くには行の間隔が足りない（▲▼ で縦 88px 要るが、PC 幅の行の間隔は約 74px）。
                      記号の大きさは変えず、▲・▼・× を横に並べ、幅 44px の箱（中心が 44px ずつ離れる）＋
                      hit-44 で縦を 44px まで広げる。記号に地や枠は無いので、箱を広げても見た目は記号だけ。
                      箱の高さ 20px（h-5）は、スマホ幅で折り返したとき上の行の「30分増やす」と押せる範囲が
                      重ならないため（行の間 12px ＝ 上へ広がる分 12px） */}
                  <div className="ml-auto flex items-center leading-none">
                    <button
                      type="button"
                      aria-label="上へ"
                      disabled={i === 0}
                      onClick={() => move(r.segment.id, -1)}
                      className="hit-44 h-5 w-11 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      aria-label="下へ"
                      disabled={i === result.rows.length - 1}
                      onClick={() => move(r.segment.id, 1)}
                      className="hit-44 h-5 w-11 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      aria-label="削除"
                      onClick={() => remove(r.segment.id)}
                      className="hit-44 h-5 w-11 text-slate-400 hover:text-slate-600"
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <NeuButton onClick={addSeg} className="mt-3 !py-1.5">
              ＋ 組み合わせ追加
            </NeuButton>
          </Panel>

          <Panel title="結果">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat
                label="到達ポイント"
                value={result.totalPoints.toLocaleString()}
              />
              <Stat label="総稼働" value={fmtDuration(result.totalMinutes)} />
              <Stat
                label="消費ライボ"
                value={`${result.totalLB}`}
                sub={`自然回復 ${Math.floor(result.naturalLB)}`}
              />
              <Stat
                label="必要な石"
                value={result.requiredCrystals.toLocaleString()}
                sub={
                  result.requiredCrystals > 0 ? "クリスタル" : "所持で足りる"
                }
              />
            </div>
            {longRun && (
              <p className="mt-4 text-xs text-amber-600">
                ⚠
                稼働が長め。リフレッシュゲージが100%で止まる可能性（約16時間前後で頭打ち）。
                「リフレッシュゲージ」ツールで確認を。
              </p>
            )}
            {result.rows.length > 0 && (
              <>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <NeuButton onClick={copyImage} className="!py-1.5">
                    画像をコピー
                  </NeuButton>
                  <NeuButton onClick={saveImage} className="!py-1.5">
                    画像を保存
                  </NeuButton>
                  {notice && (
                    <span className="text-xs text-slate-500">{notice}</span>
                  )}
                </div>
                <canvas
                  ref={canvasRef}
                  aria-hidden
                  className="pointer-events-none absolute -left-[9999px] top-0 h-px w-px"
                />
              </>
            )}
          </Panel>
        </>
      ) : (
        <Panel title="目標から逆算">
          <div className="flex flex-wrap items-end gap-4">
            <Field label="目標ポイント" htmlFor="wt-target">
              <NeuInput
                id="wt-target"
                inputMode="numeric"
                value={targetPt}
                onChange={(e) => setTargetPt(onlyDigits(e.target.value))}
                placeholder="例: 100000000"
                className="max-w-48"
              />
            </Field>
            <Field label="焚き数">
              <TakiInput value={revTaki} onChange={setRevTaki} />
            </Field>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat
              label="必要稼働時間"
              value={targetPt ? fmtDuration(revMinutes) : "—"}
              sub={`焚き${revTaki}で`}
            />
            <Stat label="必要ライボ" value={targetPt ? `${revLB}` : "—"} />
            <Stat
              label="この焚きの時速"
              value={Math.round(hourlyRateAt(params, revTaki)).toLocaleString()}
              sub="pt/時"
            />
          </div>
          {targetPt && revMinutes > 16 * 60 && (
            <p className="mt-4 text-xs text-amber-600">
              ⚠
              必要稼働が16時間超。リフレッシュゲージの100%（続行不可）を挟むので実際はさらに時間が要ります。
            </p>
          )}
        </Panel>
      )}

      {/* ★ 主な数字は画面下に固定して 1 画面目に出す（UX 監査 2026-11-12、PR-7）。値は上の「結果」「目標から逆算」と同じ */}
      <ResultBar
        items={
          mode === "forward"
            ? [
                { label: "到達ポイント", value: result.totalPoints.toLocaleString() },
                { label: "総稼働", value: fmtDuration(result.totalMinutes) },
                {
                  label: "必要な石",
                  value: result.requiredCrystals.toLocaleString(),
                  sub: result.requiredCrystals > 0 ? "クリスタル" : "所持で足りる",
                },
              ]
            : targetPt
              ? [
                  { label: "必要稼働時間", value: fmtDuration(revMinutes), sub: `焚き${revTaki}で` },
                  { label: "必要ライボ", value: `${revLB}` },
                ]
              : []
        }
        empty="目標ポイントを入れると出ます"
      />
    </ToolPage>
  );
}
