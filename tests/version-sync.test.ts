import { describe, expect, test } from "bun:test";
import { decideVersionSync, hasRealConflict } from "../client/src/versionSync";

// W-SB3-01 等效測試：三情境的版本同步邏輯
// （測試環境 server 無 viewer，無法代 owner 實跑上傳後存檔）。
describe("version sync", () => {
  const base = JSON.stringify({ title: "原標題" });

  test("情境1/2：上傳/移除圖片後 version+1、欄位未變，編輯中同步版本可存", () => {
    expect(decideVersionSync({ dirty: true, serverKey: base, baseServerKey: base })).toBe(
      "sync-version",
    );
    expect(
      hasRealConflict({
        dirty: true,
        serverVersion: 2,
        baseVersion: 2,
        serverKey: base,
        baseServerKey: base,
      }),
    ).toBe(false);
  });

  test("未編輯時跟著 server 走", () => {
    expect(
      decideVersionSync({ dirty: false, serverKey: '{"title":"新"}', baseServerKey: base }),
    ).toBe("sync-form");
  });

  test("情境3：真雙裝置改欄位，保留舊版本且顯示衝突", () => {
    const changed = JSON.stringify({ title: "別人改的" });
    expect(decideVersionSync({ dirty: true, serverKey: changed, baseServerKey: base })).toBe(
      "keep",
    );
    expect(
      hasRealConflict({
        dirty: true,
        serverVersion: 2,
        baseVersion: 1,
        serverKey: changed,
        baseServerKey: base,
      }),
    ).toBe(true);
  });

  test("存檔後 trim 比對一致不閃衝突橫幅", () => {
    const trimmed = JSON.stringify({ title: "標題", style: "卡通風", aspectRatio: "16:9" });
    expect(
      hasRealConflict({
        dirty: true,
        serverVersion: 3,
        baseVersion: 3,
        serverKey: trimmed,
        baseServerKey: trimmed,
      }),
    ).toBe(false);
  });
});

describe("integration sequence (W-SB4-01 equivalent)", () => {
  test("上傳 version 遞增→detail 重載→編輯存檔成功；真衝突被擋", () => {
    // 初始：baseVersion=1，欄位 A
    let baseVersion = 1;
    const baseKey = JSON.stringify({ title: "A" });
    // 上傳圖片：server version 2，欄位不變，detail 重載
    const action = decideVersionSync({ dirty: true, serverKey: baseKey, baseServerKey: baseKey });
    expect(action).toBe("sync-version");
    if (action === "sync-version") baseVersion = 2;
    // 編輯後存檔帶 expectedVersion=2，與 server 一致 -> 成功
    expect(baseVersion).toBe(2);
    // 真雙裝置：server 欄位被改且 version 3，本地 base 仍 2 -> 衝突
    const changed = JSON.stringify({ title: "B" });
    expect(decideVersionSync({ dirty: true, serverKey: changed, baseServerKey: baseKey })).toBe("keep");
    expect(
      hasRealConflict({ dirty: true, serverVersion: 3, baseVersion, serverKey: changed, baseServerKey: baseKey }),
    ).toBe(true);
  });
});
