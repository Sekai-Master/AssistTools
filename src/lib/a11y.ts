import { type KeyboardEvent, type RefObject, useEffect } from "react";

/**
 * div など非フォーカス要素を「ボタンのように」キーボード操作可能にする props。
 *
 * このアプリの中核操作（楽曲選択・プラン選択）は div+onClick で実装されており、
 * Tab でフォーカスできずキーボードだけのユーザーが操作を完了できなかった。
 * 各所で同じ role/tabIndex/onKeyDown を書くと抜け漏れるので1箇所にまとめる。
 *
 * role を上書きしたい場合（listbox の option など）はスプレッド後に role を指定する:
 *   <div {...clickableProps(onSelect)} role="option" aria-selected={...} />
 */
export function clickableProps(onClick?: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick,
    onKeyDown: (e: KeyboardEvent) => {
      if (!onClick) return;
      // Enter / Space をネイティブボタンと同じく発火させる。
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    },
  };
}

/**
 * モーダルの共通アクセシビリティ。
 *  - Escape で閉じる
 *  - 背景スクロールをロック（PC はスクロールバーが消えた幅を右の余白で埋め、画面を左右にずらさない）
 *  - Tab をモーダル内で巡回させるフォーカストラップ
 *  - 開いたら先頭要素にフォーカス、閉じたら元の要素へ戻す
 * containerRef はダイアログ本体の要素。
 *
 * ★ 入れ子にしてよい（窓の中の「取り込む」の確認など、ダイアログの中にダイアログが開く）。
 *   キー操作は内側のダイアログの中で起きたものを外側が拾わない（Escape で外側まで閉じない）。
 *   背面のスクロールの止めは開いている数で数え、最後の 1 つが閉じたときだけ開く前の値へ戻す
 *   （内側を閉じても外側の止めを外さない。外側と内側が同時に消えても、後始末の順に関係なく戻る）。
 */
let scrollLocks = 0;
let unlockedStyle = { overflow: "", paddingRight: "" };

function lockScroll() {
  if (scrollLocks === 0) {
    unlockedStyle = { overflow: document.body.style.overflow, paddingRight: document.body.style.paddingRight };
    // スクロールバーの幅は止める前に測る（止めると消えて 0 になる）。スマホは重なる表示なので 0
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks > 0) return;
  document.body.style.overflow = unlockedStyle.overflow;
  document.body.style.paddingRight = unlockedStyle.paddingRight;
}

export function useModalA11y(
  isOpen: boolean,
  onClose: () => void,
  containerRef: RefObject<HTMLElement | null>
) {
  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    const prevFocus = document.activeElement as HTMLElement | null;
    lockScroll();

    const focusables = (): HTMLElement[] => {
      if (!container) return [];
      return Array.from(
        container.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
    };

    // autoFocus 等で既にモーダル内へフォーカスが入っていれば奪わない。
    if (!container?.contains(document.activeElement)) {
      (focusables()[0] ?? container)?.focus?.();
    }

    const onKey = (e: globalThis.KeyboardEvent) => {
      // 内側のダイアログの中で起きたキーは、内側に任せる
      const owner = e.target instanceof Element ? e.target.closest('[role="dialog"]') : null;
      if (owner && container && owner !== container && container.contains(owner)) return;
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        container?.focus?.();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === container)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlockScroll();
      // ★ preventScroll。押した要素は開く時点で見えていたので、戻すときに画面を動かさない。
      //   無いと、下が画面外にはみ出た縦長の要素（更新履歴の告知画像など）で、閉じた瞬間に
      //   その要素を画面内へ送るぶんスクロールが飛ぶ（1280×800 で 293px、2026-11-12 実測）
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, [isOpen, onClose, containerRef]);
}

/** キーボードフォーカス時にリングを出す共通クラス（focus-visible のみ＝マウス時は出さない）。 */
export const FOCUS_RING =
  "focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/70 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950";
