import { useCallback, useEffect, useId, useRef, type ReactNode } from "react";
import { useModalA11y } from "../../../lib/a11y";
import { ActionButton } from "../../../components/ui/ActionButton";

/**
 * 入力画面の選択・編集の窓（画面の下から出る）。PC では中央に出す。
 * 作法（data-overlay・useModalA11y・背景の押下で閉じる）は SongSearchModal・CellSheetFrame と同じ。
 *
 * ★ 中の入力は親の状態をそのまま書き換える（下書きを持たない）。閉じても決定しても値は残る。
 *   「決定」は閉じるだけでなく、onDone（例: 現在ポイントを確かめた印）を呼ぶ。
 * ★ onClose は呼ぶ側で毎回作り直してよい。useModalA11y は onClose が替わると開き直す
 *   （フォーカスが窓の外へ飛ぶ）ので、ここで 1 つの関数に固定して渡す。
 */
export function BottomSheet({
  title,
  onClose,
  onDone,
  children,
}: {
  title: string;
  onClose: () => void;
  onDone?: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const close = useCallback(() => closeRef.current(), []);
  useModalA11y(true, close, dialogRef);

  return (
    <div
      data-overlay=""
      // m-0: ページの段（space-y）の中に置かれても、余白で窓の位置がずれないように
      className="fixed inset-0 z-50 m-0 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && e.detail < 2) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="neu-panel flex max-h-[90dvh] w-full max-w-lg flex-col rounded-b-none p-4 focus:outline-none sm:rounded-2xl sm:p-6"
      >
        <div className="flex shrink-0 items-center justify-between gap-4">
          <h2 id={titleId} className="text-base font-bold text-slate-700">
            {title}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="閉じる"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-xl leading-none text-slate-500 hover:text-slate-600"
          >
            ×
          </button>
        </div>
        {/* 吹き出し（InfoTip）が下へはみ出しても読めるよう、中身だけを縦に送る */}
        <div className="-mx-4 mt-2 min-h-0 overflow-y-auto px-4 pb-2 pt-2 sm:-mx-6 sm:px-6">{children}</div>
        <ActionButton
          className="mt-4 w-full shrink-0 text-base"
          onClick={() => {
            onDone?.();
            close();
          }}
        >
          決定
        </ActionButton>
      </div>
    </div>
  );
}
