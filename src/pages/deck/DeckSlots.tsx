import { NeuButton } from "../../components/ui/NeuButton";
import { NeuInput } from "../../components/ui/NeuInput";
import { cn } from "../../lib/utils";
import { UNIT_SHORT, characterName } from "./lib/characters";
import { RarityBadge } from "./RarityBadge";
import {
  applyTrained,
  isTrainable,
  levelCapOf,
  showsTrainedArt,
  usesTrainedSkill,
  type CatalogCard,
} from "./lib/deckInputs";
import type { CardState } from "./lib/deckStore";
import { isCharacterRankMissing } from "./lib/skill";
import { CardThumb } from "./CardThumb";

/**
 * 編成の5枠。
 *
 * ★ 育成状態（Lv・特訓・マスターランク・前後編・キャンバス）は**カードに紐づく**もので、
 *   編成に紐づくものではない（deckStore.ts の設計）。ここでの編集は所持カード台帳を
 *   直接書き換える＝他の編成にも同時に反映される。それが現実に合っている。
 *
 * ★ マスターランクは既定 0 で「未設定」を持たない（Nori 指示 2026-08-02）。
 *   画面ではサムネイル左下のひし形（ゲームと同じ見た目）で出す。
 */

const chip = (active: boolean, className?: string) =>
  cn(
    "rounded-full px-2.5 py-1 text-xs font-bold transition-colors",
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]",
    active ? "neu-selected" : "bg-neu text-slate-500 shadow-neu-sm",
    className
  );

function CardStateEditor({
  card,
  state,
  onChange,
}: {
  card: CatalogCard;
  state: CardState;
  onChange: (patch: Partial<CardState>) => void;
}) {
  // ★ 特訓前は上限が10低い（★3=40 / ★4=50）。実機で作れない状態を入力させない。
  const maxLevel = levelCapOf(card, state.trained);
  const trainable = isTrainable(card);

  return (
    <div className="mt-2 space-y-2 border-t border-[color:color-mix(in_srgb,var(--neu-ink)_10%,transparent)] pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500">Lv</span>
        <NeuInput
          inputMode="numeric"
          aria-label="レベル"
          value={String(state.level)}
          onChange={(e) => {
            const v = Number(e.target.value.replace(/[^0-9]/g, ""));
            // 上限はレアリティで決まる（★1=20 … ★4=60）。超えた入力は上限で止める。
            onChange({ level: Math.min(Math.max(v || 1, 1), maxLevel) });
          }}
          className="max-w-16 py-1 text-center text-sm"
        />
        <span className="text-xs text-slate-400">/ {maxLevel}</span>
        <button
          type="button"
          onClick={() => onChange({ level: maxLevel })}
          className={chip(false, "!text-xs")}
        >
          上限
        </button>

        {/* ★1・★2 は特訓しても加算が0なので、トグル自体を出さない（迷わせない）。 */}
        {trainable && (
          <button
            type="button"
            aria-pressed={state.trained}
            // 上限レベルと後編の連動は applyTrained が面倒を見る（画面では持たない）。
            onClick={() => onChange(applyTrained(state, card, !state.trained))}
            className={chip(state.trained)}
          >
            特訓
          </button>
        )}
        <button
          type="button"
          aria-pressed={state.episodes.first}
          onClick={() => onChange({ episodes: { ...state.episodes, first: !state.episodes.first } })}
          className={chip(state.episodes.first)}
        >
          前編
        </button>
        <button
          type="button"
          aria-pressed={state.episodes.latter}
          onClick={() => onChange({ episodes: { ...state.episodes, latter: !state.episodes.latter } })}
          className={chip(state.episodes.latter)}
        >
          後編
        </button>
        <button
          type="button"
          aria-pressed={state.canvas}
          onClick={() => onChange({ canvas: !state.canvas })}
          className={chip(state.canvas)}
        >
          キャンバス
        </button>

        {/* ★ 絵を特訓前に戻す。行の一番右にアイコンだけで置く。
            特訓を外して絵を戻すと、上限レベルと後編まで巻き添えで動いてしまう。
            ★ 特訓後スキルを持つカード（ブルフェス）は、ゲームと同じく絵の面でスキルも切り替わる
            （deckInputs.showsTrainedArt）。それ以外のカードでは計算に効かない。文言もそれに合わせる。 */}
        {trainable && state.trained && (
          <button
            type="button"
            aria-pressed={!!state.artUntrained}
            aria-label={card.stSkillId != null ? "絵とスキルを特訓前と切り替える" : "絵を特訓前と切り替える"}
            title={
              card.stSkillId != null
                ? "絵とスキルを特訓前と切り替えます"
                : "絵だけ特訓前と切り替えます（計算には影響しません）"
            }
            onClick={() => onChange({ artUntrained: !state.artUntrained })}
            className={cn(
              "ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]",
              state.artUntrained ? "neu-selected" : "bg-neu text-slate-500 shadow-neu-sm"
            )}
          >
            <span className="material-icons text-base" aria-hidden>
              autorenew
            </span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {/* ★ 既定は 0。「未設定」という状態は持たない（Nori 指示 2026-08-02）。 */}
        <span className="mr-1 text-xs text-slate-500">MR</span>
        {[0, 1, 2, 3, 4, 5].map((mr) => (
          <button
            key={mr}
            type="button"
            aria-pressed={state.masterRank === mr}
            onClick={() => onChange({ masterRank: mr })}
            className={chip(state.masterRank === mr)}
          >
            {mr}
          </button>
        ))}
      </div>

      {/* ★ スキルレベル。カードが決まっていればスキル値は計算できるので、
          手で「150/710」を入れなくてよくなる（内部値・実効値の自動算出）。 */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-xs text-slate-500">SL</span>
        {[1, 2, 3, 4].map((sl) => (
          <button
            key={sl}
            type="button"
            aria-pressed={(state.skillLevel ?? 1) === sl}
            onClick={() => onChange({ skillLevel: sl })}
            className={chip((state.skillLevel ?? 1) === sl)}
          >
            {sl}
          </button>
        ))}
      </div>
    </div>
  );
}

export function DeckSlots({
  slots,
  states,
  leaderIndex,
  openIndex,
  onPick,
  onClear,
  onLeader,
  onToggleOpen,
  onStateChange,
  characterRanks,
}: {
  slots: (CatalogCard | null)[];
  states: Record<number, CardState>;
  /** キャラクターランク（ブルフェスの特訓後スキルの未入力の印に使う）。 */
  characterRanks?: Record<number, number>;
  leaderIndex: number;
  /** 育成状態の編集を開いている枠。null なら全部閉じている。 */
  openIndex: number | null;
  onPick: (index: number) => void;
  onClear: (index: number) => void;
  onLeader: (index: number) => void;
  onToggleOpen: (index: number) => void;
  onStateChange: (cardId: number, patch: Partial<CardState>) => void;
}) {
  return (
    <ul className="space-y-2">
      {slots.map((card, i) => {
        const state = card ? states[card.id] : undefined;
        return (
          <li key={i} className={card ? "rounded-lg border border-slate-300 p-3" : "neu-inset"}>
            {!card ? (
              <button
                type="button"
                onClick={() => onPick(i)}
                className="flex w-full items-center gap-3 p-3 text-left text-sm text-slate-500"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center text-lg">
                  ＋
                </span>
                {i + 1}枠目：カードを選ぶ
              </button>
            ) : (
              <>
                <div className="flex items-start gap-2">
                  {/* 特訓の有無で絵が変わる。編成の状態がそのまま見た目に出る。 */}
                  {/* マスターランクはゲームと同じくカードの左下にひし形で出す。 */}
                  <CardThumb
                    card={card}
                    trained={showsTrainedArt(card, state)}
                    masterRank={state?.masterRank ?? 0}
                    size={48}
                  />
                  {/* 幅は固定。★4 と Birthday でバッジの幅が違うと、
                      5枠を縦に並べたときカード名の頭がガタつく（RarityBadge 参照）。 */}
                  <RarityBadge attr={card.attr} rarity={card.rarity} className="mt-0.5" />
                  <button
                    type="button"
                    onClick={() => onToggleOpen(i)}
                    aria-expanded={openIndex === i}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate text-sm font-bold text-slate-700">{card.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {characterName(card.ch)}
                      {card.supportUnit && ` ・ ${UNIT_SHORT[card.supportUnit] ?? card.supportUnit}`}
                      {state && ` ・ Lv${state.level}`}
                      {state?.trained && " 特訓"}
                      {/* マスターランクはサムネのひし形で出しているので、文字では繰り返さない。 */}
                      {state && ` ・ SL${state.skillLevel ?? 1}`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLeader(i)}
                    aria-pressed={leaderIndex === i}
                    title="リーダーにする（イベントボーナスのリーダー上乗せが効く）"
                    className={chip(leaderIndex === i, "shrink-0")}
                  >
                    リーダー
                  </button>
                  <button
                    type="button"
                    onClick={() => onClear(i)}
                    aria-label={`${i + 1}枠目を外す`}
                    className="shrink-0 text-slate-400 hover:text-slate-600"
                  >
                    ×
                  </button>
                </div>
                {/* ★ ブルフェスの特訓後スキルはキャラクターランクで伸びる。ランクが空だと +0 で計算しているので、
                    編集パネルを開かない人にも見えるよう、閉じた枠にも出す（開いていても出ている）。
                    名前の列の中だとスマホ幅で「キャラランク未／入力」と折れたので、行の下にサムネの右から 1 行で置く（2026-11-25）。 */}
                {usesTrainedSkill(card, state) && isCharacterRankMissing(characterRanks, card.ch) && (
                  <p className="mt-1 whitespace-nowrap pl-14 text-xs text-rose-600">キャラランク未入力</p>
                )}

                {openIndex === i && state && (
                  <>
                    <CardStateEditor
                      card={card}
                      state={state}
                      onChange={(patch) => onStateChange(card.id, patch)}
                    />
                    <div className="mt-2 flex justify-end">
                      <NeuButton className="hit-44 !px-3 !py-1 !text-xs" onClick={() => onPick(i)}>
                        別のカードに差し替え
                      </NeuButton>
                    </div>
                  </>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
