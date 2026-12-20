import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * ラベルの横の小さな丸い「i」。押したときだけ補足の吹き出しを出す（もう一度押すか、外を押すと閉じる）。
 *
 * ★ 補足は画面に直置きしない（Nori 2026-12-20、アナライザーの入力画面 V5）。読む人だけが開く。
 * ★ 吹き出しは「いちばん近い position の付いた祖先」の幅いっぱいに、その下へ出る。置く行に relative を付ける。
 *   ボタンの位置を動かしたいときは buttonClassName（absolute など）で動かす。外側の span には位置を付けない
 *   （付けると吹き出しの基準がボタンの小さな箱になる）。
 * ★ ラベル（<label>）の中や、行のボタンの中に入れない。兄弟に置く（入れ子のボタンと、押す範囲の重なりを避ける）。
 * 押せる範囲は hit-44 で 44px 四方（見た目は 20px）。アイコンは SVG（絵文字は使わない）。
 * 開いたら吹き出しが見える所までだけスクロールする（下からの窓の中で、窓の下端に隠れないように）。
 */
export function InfoTip({
  label,
  children,
  buttonClassName,
}: {
  /** 何の補足か（読み上げ用。例「目標ポイントの補足」） */
  label: string;
  children: ReactNode;
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const popId = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (open) popRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // 開いている間の Escape は吹き出しだけを閉じる。窓（useModalA11y）も document で Escape を聞いているので、
    // 捕獲の段で先に受けて止める（止めないと窓ごと閉じる）
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <span ref={wrapRef}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-describedby={open ? popId : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "hit-44 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-500",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--unit-color)]",
          open && "text-[color:var(--unit-text)]",
          buttonClassName
        )}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="8.75" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="10" cy="6.25" r="1.25" fill="currentColor" />
          <rect x="9" y="8.75" width="2" height="6" rx="1" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <span
          ref={popRef}
          id={popId}
          role="note"
          className="absolute left-0 right-0 top-full z-20 mt-2 block rounded-lg border border-slate-300 bg-neu p-3 text-left text-sm font-normal text-slate-600 shadow-neu [word-break:auto-phrase]"
        >
          {children}
        </span>
      )}
    </span>
  );
}
