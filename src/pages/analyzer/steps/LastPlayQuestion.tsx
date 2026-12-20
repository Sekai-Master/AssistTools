import { useEffect, useId, useRef, useState } from "react";
import { Field } from "../../../components/ui/Field";
import { NeuInput } from "../../../components/ui/NeuInput";
import { NeuButton } from "../../../components/ui/NeuButton";
import { ActionButton } from "../../../components/ui/ActionButton";
import { InfoTip } from "../../../components/ui/InfoTip";
import { SongSearchModal } from "../../../components/SongSearchModal";
import { onJacketError } from "../../../lib/img";
import { cn } from "../../../lib/utils";
import { earnFinalPtError, lastPlayFieldVisibility, type LastPlayMode } from "../lib/lastPlay";
import type { AliasEntry } from "../../bingo/useBingoMusics";
import type { SuggestMusic } from "./liveAdjust/types";

/** ラストプレイの答え（確定した値）。 */
export interface LastPlayAnswer {
  mode: LastPlayMode;
  finalText: string;
  songId: string;
  anySong: boolean;
}

/**
 * 「希望Ptを稼ぐ」の曲の決め方（v1.37.0）。any は曲を選ばず、基礎点ごとに候補を並べる
 * （利用者の要望「希望ポイントがあるだけで曲は何でもよいパターン」）。
 */
const EARN_SONG_LABEL = { pick: "曲を選ぶ", any: "曲は問わない" } as const;

const INFO = {
  heading: "最後の1本をどう終えるか。未選択曲はエビ（基礎点100）を自動割当します",
  // 曲は問わないときは曲を割り当てないので、エビの自動割当の案内を出さない（下の説明と食い違うため。#325）
  headingAnySong: "最後の1本をどう終えるか",
  scoreZero: "最後の1本を叩かずスコア0で終える締め方です。獲得Ptは計算時に自動算出されます",
  anySong:
    "曲を選ばずに計算します。結果には、この希望ポイントをちょうど取れるボーナス・ライブボーナス・スコア帯を、基礎点ごとに曲の例と並べます。",
} as const;

const CARD =
  "neu-raised flex min-h-16 w-full items-center rounded-xl px-4 py-4 text-left text-base font-bold text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]";

/**
 * ラストプレイの質問（「シミュレーション開始」のあとの最初の画面。2026-12-20、Nori 承認の試作 V5）。
 * ラストプレイは結果の計算の前に決める必要があるので、入力画面から外して開始のあとに聞く。
 *
 * 3 択のカード。「指定しない」は押した時点で確定。「希望Ptを稼ぐ」「スコア0でクリア」は、カードの下に
 * 曲の行（と希望Pt）が開き、「決定」で確定する。出し分けは lastPlayFieldVisibility、希望Ptの検証は
 * earnFinalPtError（計算するボタンのときと同じ文言・同じ条件）。
 * 中の値は下書きで、「決定」「指定しない」で onCommit に渡し、「戻る」では捨てる。
 *
 * @param gap 目標 − 現在（希望Ptがこれを超えないかの検証に使う）
 */
export function LastPlayQuestion({
  initial,
  gap,
  musics,
  aliases,
  jacketBase,
  error,
  onBack,
  onCommit,
}: {
  initial: LastPlayAnswer;
  gap: number;
  musics: ReadonlyArray<SuggestMusic>;
  aliases: AliasEntry[];
  jacketBase: string;
  /** 確定のあとの計算で落ちたときの文（今いるこの画面に出す） */
  error: string | null;
  onBack: () => void;
  onCommit: (answer: LastPlayAnswer) => void;
}) {
  const headingId = useId();
  const [draftMode, setDraftMode] = useState<Exclude<LastPlayMode, "none"> | null>(
    initial.mode === "none" ? null : initial.mode
  );
  const [finalText, setFinalText] = useState(initial.finalText);
  const [songId, setSongId] = useState(initial.songId);
  const [anySong, setAnySong] = useState(initial.anySong);
  const [earnError, setEarnError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // 開始・行から来たとき、押したボタンは画面から消えるので、フォーカスを問いの見出しへ送る（読み上げの位置を失わない）
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const visibility = lastPlayFieldVisibility(draftMode ?? "none");
  const earnAnySong = draftMode === "earn" && anySong;
  const selectedSong = musics.find((m) => m.id === songId);

  const pickMode = (m: Exclude<LastPlayMode, "none">) => {
    setDraftMode(m);
    setEarnError(null);
  };
  const commit = (mode: LastPlayMode) => onCommit({ mode, finalText, songId, anySong });
  const decide = () => {
    if (draftMode === "earn") {
      const err = earnFinalPtError(finalText, gap);
      setEarnError(err);
      if (err) return;
    }
    if (draftMode) commit(draftMode);
  };

  const songRow = visibility.showSong && !earnAnySong && (
    <div className="flex items-center gap-3">
      {selectedSong ? (
        <img
          src={`${jacketBase}${selectedSong.jacketLink}`}
          alt=""
          className="h-12 w-12 shrink-0 rounded-lg object-cover shadow-neu-sm"
          onError={onJacketError}
        />
      ) : (
        <div className="h-12 w-12 shrink-0 rounded-lg bg-neu shadow-neu-inset" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-slate-700">{selectedSong ? selectedSong.title : "未選択（エビ）"}</p>
        <p className="text-xs text-slate-500">基礎点 {selectedSong ? selectedSong.basePoint : 100}</p>
      </div>
      <NeuButton className="hit-44 shrink-0 !px-3 !py-2 !text-xs" onClick={() => setModalOpen(true)}>
        曲を選択
      </NeuButton>
    </div>
  );

  const decideButton = (
    <ActionButton className="w-full text-base" onClick={decide}>
      決定
    </ActionButton>
  );

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="hit-44 text-sm font-bold"
        style={{ color: "var(--unit-text)" }}
      >
        戻る
      </button>
      <div className="relative flex items-center gap-2">
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-base font-bold text-slate-700 outline-none">
          ラストプレイはどうしますか？
        </h2>
        <InfoTip label="ラストプレイの補足">{earnAnySong ? INFO.headingAnySong : INFO.heading}</InfoTip>
      </div>

      <div className="space-y-3">
        <button type="button" className={cn(CARD, "neu-tactile")} onClick={() => commit("none")}>
          指定しない
        </button>

        <button
          type="button"
          aria-expanded={draftMode === "earn"}
          className={cn(CARD, draftMode === "earn" ? "ring-2 ring-[color:var(--unit-color)]" : "neu-tactile")}
          onClick={() => pickMode("earn")}
        >
          希望Ptを稼ぐ
        </button>
        {draftMode === "earn" && (
          <div className="neu-panel space-y-4 p-4">
            <div className="relative flex items-center gap-2">
              <div className="flex flex-1 gap-2">
                {(["pick", "any"] as const).map((k) => (
                  <NeuButton
                    key={k}
                    active={anySong === (k === "any")}
                    className="hit-44 flex-1 !text-xs sm:!text-sm"
                    onClick={() => setAnySong(k === "any")}
                  >
                    {EARN_SONG_LABEL[k]}
                  </NeuButton>
                ))}
              </div>
              <InfoTip label="曲は問わないの補足">{INFO.anySong}</InfoTip>
            </div>
            {songRow}
            <Field label="希望Pt" htmlFor="pa-final">
              <NeuInput
                id="pa-final"
                inputMode="numeric"
                value={finalText}
                onChange={(e) => {
                  setFinalText(e.target.value);
                  setEarnError(null);
                }}
                placeholder="例: 1005（無ければ0）"
              />
            </Field>
            {earnError && (
              <p role="alert" className="text-sm text-rose-600">
                {earnError}
              </p>
            )}
            {decideButton}
          </div>
        )}

        <div className="relative">
          <button
            type="button"
            aria-expanded={draftMode === "scoreZero"}
            className={cn(CARD, "pr-16", draftMode === "scoreZero" ? "ring-2 ring-[color:var(--unit-color)]" : "neu-tactile")}
            onClick={() => pickMode("scoreZero")}
          >
            スコア0でクリア
          </button>
          <InfoTip label="スコア0でクリアの補足" buttonClassName="absolute right-4 top-1/2 -translate-y-1/2">
            {INFO.scoreZero}
          </InfoTip>
        </div>
        {draftMode === "scoreZero" && (
          <div className="neu-panel space-y-4 p-4">
            {songRow}
            {decideButton}
          </div>
        )}
      </div>

      {error && (
        <div className="neu-panel p-4 text-sm text-rose-600" role="alert">
          {error}
        </div>
      )}

      {modalOpen && (
        <SongSearchModal
          musics={[...musics]}
          aliases={aliases}
          jacketBase={jacketBase}
          title="ラストプレイの楽曲を選択"
          meta={(m) => `基礎点 ${m.basePoint}`}
          onSelect={(m) => {
            setSongId(m.id);
            setModalOpen(false);
          }}
          onClose={() => setModalOpen(false)}
        />
      )}
    </section>
  );
}
