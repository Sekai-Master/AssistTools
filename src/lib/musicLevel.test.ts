import { describe, expect, it } from "vitest";
import { levelText } from "./musicLevel";

describe("levelText", () => {
  it("+ の譜面は数のあとに + を付ける", () => {
    expect(levelText(31, true)).toBe("31+");
  });

  it("+ でない譜面・欄が無い譜面は数だけ", () => {
    expect(levelText(31, false)).toBe("31");
    expect(levelText(31)).toBe("31");
  });
});
