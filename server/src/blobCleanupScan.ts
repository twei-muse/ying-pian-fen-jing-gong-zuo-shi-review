// 刪除專案後的 blob 分頁掃描清理（W-SB3-02）：
// 逐批刪除 list 回傳的項目（包含已知 keys）後再掃描，直到掃不到為止；
// 刪除失敗的 key 記錄後排除、繼續掃下一批，不中斷分頁推進。
export async function scanDeleteBlobs(args: {
  list: () => Promise<string[]>;
  deleteOne: (key: string) => Promise<boolean>;
  maxRounds?: number;
  /** 目前仍被引用的 keys，重掃時跳過不刪（SB5-01）。 */
  keepKeys?: Set<string>;
}): Promise<{ deleted: number; failed: number; scanFailed: boolean; scanIncomplete: boolean }> {
  const failedKeys = new Set<string>();
  let deleted = 0;
  let scanFailed = false;
  const maxRounds = args.maxRounds ?? 50;
  for (let round = 0; round < maxRounds; round++) {
    let listed: string[];
    try {
      listed = await args.list();
    } catch {
      scanFailed = true;
      break;
    }
    const targets = listed.filter((key) => !failedKeys.has(key) && !args.keepKeys?.has(key));
    if (targets.length === 0) {
      // 整頁都是刪除失敗的 keys：無法推進分頁，後續頁可能還有孤兒，
      // 標記掃描未完成，呼叫端記錄待重掃，失敗 keys 清掉後再掃。
      return { deleted, failed: failedKeys.size, scanFailed, scanIncomplete: listed.length > 0 };
    }
    for (const key of targets) {
      if (await args.deleteOne(key)) {
        deleted++;
      } else {
        failedKeys.add(key);
      }
    }
  }
  // 輪次上限用完仍未掃空：標記未完成，呼叫端記錄待重掃，不靜默漏掃。
  return { deleted, failed: failedKeys.size, scanFailed, scanIncomplete: !scanFailed };
}

/** 專案目前引用的全部 image key（九宮格、關鍵畫面、各格）。 */
export function collectReferencedKeys(
  project: { gridImageKey: string | null; keyframeImageKey: string | null } | null,
  shots: Array<{ imageKey: string | null }>,
): Set<string> {
  const keys = new Set<string>();
  if (!project) return keys;
  if (project.gridImageKey) keys.add(project.gridImageKey);
  if (project.keyframeImageKey) keys.add(project.keyframeImageKey);
  for (const shot of shots) {
    if (shot.imageKey) keys.add(shot.imageKey);
  }
  return keys;
}
