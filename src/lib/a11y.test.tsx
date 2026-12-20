/**
 * @vitest-environment jsdom
 *
 * モーダルを開くと背面のスクロールを止める。PC ではスクロールバーが消えた幅だけ画面が右にずれるので、
 * その幅を body の右の余白で埋める（スマホはスクロールバーが重なるので幅 0、何もしない）。
 */
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useModalA11y } from "./a11y";

afterEach(() => {
  cleanup();
  document.body.removeAttribute("style");
});

function Modal() {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(true, () => {}, ref);
  return <div ref={ref} role="dialog" tabIndex={-1} />;
}

/** スクロールバーの幅（innerWidth − clientWidth）を決める。 */
function setScrollbar(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1280 - width });
}

describe("useModalA11y の背面スクロールの停止", () => {
  it("PC（スクロールバーあり）では、消えた幅を右の余白で埋め、閉じたら戻す", () => {
    setScrollbar(15);
    const { unmount } = render(<Modal />);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.body.style.paddingRight).toBe("15px");
    unmount();
    expect(document.body.style.overflow).toBe("");
    expect(document.body.style.paddingRight).toBe("");
  });

  it("スマホ（スクロールバーが重なる・幅 0）では余白を足さない", () => {
    setScrollbar(0);
    render(<Modal />);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.body.style.paddingRight).toBe("");
  });
});

/** 外側の窓の中に、内側の確認が開く形（アナライザーの窓の「取り込む」）。 */
function Nested({ inner, onOuter, onInner }: { inner: boolean; onOuter: () => void; onInner: () => void }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  useModalA11y(true, onOuter, outerRef);
  useModalA11y(inner, onInner, innerRef);
  return (
    <div ref={outerRef} role="dialog" tabIndex={-1}>
      <button type="button">外</button>
      {inner && (
        <div ref={innerRef} role="dialog" tabIndex={-1}>
          <button type="button">内</button>
        </div>
      )}
    </div>
  );
}

describe("useModalA11y の入れ子", () => {
  it("内側で Escape を押すと内側だけが閉じ、内側を閉じても背面のスクロールは止めたまま", () => {
    setScrollbar(0);
    const onOuter = vi.fn();
    const onInner = vi.fn();
    const { rerender, getByText } = render(<Nested inner onOuter={onOuter} onInner={onInner} />);
    fireEvent.keyDown(getByText("内"), { key: "Escape" });
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(onOuter).not.toHaveBeenCalled();
    rerender(<Nested inner={false} onOuter={onOuter} onInner={onInner} />);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(getByText("外"), { key: "Escape" });
    expect(onOuter).toHaveBeenCalledTimes(1);
  });

  it("外側と内側が同時に消えても（ページの移動など）、背面のスクロールの止めは外れる", () => {
    setScrollbar(15);
    const { unmount } = render(<Nested inner onOuter={() => {}} onInner={() => {}} />);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
    expect(document.body.style.paddingRight).toBe("");
  });
});

describe("useModalA11y のフォーカスの戻し", () => {
  it("閉じたら開く前の要素へ戻し、そのとき画面をスクロールさせない（preventScroll）", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const spy = vi.spyOn(opener, "focus");
    const { unmount } = render(<Modal />);
    unmount();
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(opener);
    spy.mockRestore();
    opener.remove();
  });
});
