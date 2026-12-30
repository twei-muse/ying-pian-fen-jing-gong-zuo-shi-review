import { describe, expect, test } from "bun:test";
import { collectReferencedKeys, scanDeleteBlobs } from "../server/src/blobCleanupScan";

// W-SB3-02 等效測試：分頁掃描不漏孤兒、刪除失敗不中斷。
describe("scanDeleteBlobs", () => {
  test("第一頁全是已知 keys、第二頁有孤兒時能掃到並清理", async () => {
    const store = new Set(["known-1", "known-2", "orphan-1"]);
    const pageSize = 2;
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store).slice(0, pageSize),
      deleteOne: async (key) => store.delete(key),
    });
    expect(store.size).toBe(0);
    expect(result.deleted).toBe(3);
    expect(result.failed).toBe(0);
    expect(result.scanFailed).toBe(false);
  });

  test("刪除失敗不中斷後續分頁", async () => {
    const store = new Set(["bad-1", "ok-1", "orphan-2"]);
    const pageSize = 2;
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store).slice(0, pageSize),
      deleteOne: async (key) => {
        if (key === "bad-1") return false;
        return store.delete(key);
      },
    });
    // bad-1 刪不掉留在 store，其餘（含第二頁 orphan-2）都清掉。
    expect(Array.from(store)).toEqual(["bad-1"]);
    expect(result.failed).toBe(1);
    expect(result.deleted).toBe(2);
  });

  test("第一頁全部刪除失敗、第二頁有孤兒：標記掃描未完成待重掃", async () => {
    const store = new Set(["bad-1", "bad-2", "orphan-3"]);
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store).slice(0, 2),
      deleteOne: async () => false,
    });
    expect(result.failed).toBe(2);
    expect(result.scanIncomplete).toBe(true);
    expect(store.has("orphan-3")).toBe(true);
  });

  test("輪次上限用完標記掃描未完成", async () => {
    const store = new Set(["a", "b", "c"]);
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store).slice(0, 1),
      deleteOne: async (key) => store.delete(key),
      maxRounds: 2,
    });
    expect(result.deleted).toBe(2);
    expect(result.scanIncomplete).toBe(true);
  });

  test("SB5-01：重掃保留仍被引用的活圖，只刪舊圖孤兒", async () => {
    const store = new Set(["projects/1/grid-live.png", "projects/1/keyframe-live.png", "projects/1/old.png"]);
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store),
      deleteOne: async (key) => store.delete(key),
      keepKeys: new Set(["projects/1/grid-live.png", "projects/1/keyframe-live.png"]),
    });
    expect(Array.from(store).sort()).toEqual([
      "projects/1/grid-live.png",
      "projects/1/keyframe-live.png",
    ]);
    expect(result.deleted).toBe(1);
    // 剩下的全是活圖、無法確認分頁後無孤兒：保留重掃記錄。
    expect(result.scanIncomplete).toBe(true);
  });

  test("刪除專案後重掃清全部孤兒（無引用）", async () => {
    const store = new Set(["projects/9/a.png", "projects/9/b.png"]);
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store),
      deleteOne: async (key) => store.delete(key),
      keepKeys: new Set(),
    });
    expect(store.size).toBe(0);
    expect(result.deleted).toBe(2);
  });

  test("第一頁全活圖、第二頁有孤兒：保留重掃記錄不誤刪", async () => {
    const store = new Set(["projects/1/grid.png", "projects/1/key.png", "projects/1/old.png"]);
    const keep = collectReferencedKeys(
      { gridImageKey: "projects/1/grid.png", keyframeImageKey: "projects/1/key.png" },
      [{ imageKey: null }],
    );
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store).slice(0, 2),
      deleteOne: async (key) => store.delete(key),
      keepKeys: keep,
    });
    expect(result.scanIncomplete).toBe(true);
    expect(store.has("projects/1/grid.png")).toBe(true);
    expect(store.has("projects/1/key.png")).toBe(true);
  });

  test("雙失敗流程：scan 記錄重掃只清舊圖，活圖全保留", async () => {
    // 模擬換圖舊圖刪除失敗＋個別清理記錄寫入失敗 -> 改記 scan:projects/1/
    // processCleanup 查目前引用（九宮格/關鍵畫面/各格）後重掃。
    const store = new Set([
      "projects/1/grid-live.png",
      "projects/1/keyframe-live.png",
      "projects/1/shot1-live.png",
      "projects/1/old-replaced.png",
    ]);
    const keep = collectReferencedKeys(
      { gridImageKey: "projects/1/grid-live.png", keyframeImageKey: "projects/1/keyframe-live.png" },
      [{ imageKey: "projects/1/shot1-live.png" }, { imageKey: null }],
    );
    const result = await scanDeleteBlobs({
      list: async () => Array.from(store),
      deleteOne: async (key) => store.delete(key),
      keepKeys: keep,
    });
    expect(Array.from(store).sort()).toEqual([
      "projects/1/grid-live.png",
      "projects/1/keyframe-live.png",
      "projects/1/shot1-live.png",
    ]);
    expect(result.deleted).toBe(1);
  });

  test("list 失敗回報 scanFailed 不拋錯", async () => {
    const result = await scanDeleteBlobs({
      list: async () => {
        throw new Error("list failed");
      },
      deleteOne: async () => true,
    });
    expect(result.scanFailed).toBe(true);
  });
});

describe("W-SB6 分區掃描與寬限期", () => {
  test("分區掃描：根目錄第一頁全活圖，shot 分區後頁孤兒掃得到", async () => {
    // 平台 list 分頁模擬：每 prefix 只回前 2 筆
    const store = new Set([
      "projects/1/grid-a.png",
      "projects/1/keyframe-b.png",
      "projects/1/shot-1-live.png",
      "projects/1/shot-1-orphan.png",
    ]);
    const listPage = (prefix: string) =>
      [...store].filter((k) => k.startsWith(prefix)).sort().slice(0, 2);
    const keep = new Set(["projects/1/grid-a.png", "projects/1/keyframe-b.png", "projects/1/shot-1-live.png"]);
    for (const part of ["projects/1/grid-", "projects/1/keyframe-", "projects/1/shot-"]) {
      await scanDeleteBlobs({
        list: async () => listPage(part),
        deleteOne: async (key) => { store.delete(key); return true; },
        keepKeys: keep,
      });
    }
    expect(store.has("projects/1/shot-1-orphan.png")).toBe(false);
    expect(store.has("projects/1/shot-1-live.png")).toBe(true);
  });

  test("併發新 blob skip：不刪且 scanIncomplete 保留重掃", async () => {
    const store = new Set(["projects/1/shot-1-new.png"]);
    const scan = await scanDeleteBlobs({
      list: async () => [...store],
      deleteOne: async () => "skip",
    });
    expect(scan.scanIncomplete).toBe(true);
    expect(scan.failed).toBe(0);
    expect(store.has("projects/1/shot-1-new.png")).toBe(true);
  });
});
