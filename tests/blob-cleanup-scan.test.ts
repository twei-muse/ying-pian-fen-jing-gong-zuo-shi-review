import { describe, expect, test } from "bun:test";
import { scanDeleteBlobs } from "../server/src/blobCleanupScan";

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
