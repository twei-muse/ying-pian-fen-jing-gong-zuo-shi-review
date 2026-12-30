import { describe, expect, test } from "bun:test";
import { oversizeMessage } from "../server/src/actions";

describe("W-SB10-04 逐格式超限訊息", () => {
  for (const format of ["PNG", "JPEG", "WebP", "GIF 單幀"]) {
    test(`${format} 明示上限與實際值`, () => {
      const msg = oversizeMessage(format, 9000, 10);
      expect(msg).toContain(format);
      expect(msg).toContain("8000px");
      expect(msg).toContain("9000×10");
    });
  }
});
