import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

describe("W-SB12 警告門檻與雙重檢查", () => {
  test("pendingCleanup >= 10 警告訊息存在於三操作", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app.match(/pendingCleanup >= 10/g)?.length).toBe(3);
    expect(app).toContain("異常偏多");
  });
  test("刪除前雙重引用檢查", () => {
    const actions = readFileSync("server/src/actions.ts", "utf8");
    expect(actions).toContain("const latest = await referencedImageKeys");
  });
});
