// 表單版本同步決策（SB2-01 / W-SB3-01、06）：
// - 未編輯：跟著 server 表單與 version 走。
// - 編輯中但 server 欄位與開始編輯時相同（只有 version 變，例如自己
//   上傳/移除圖片）：只同步 baseVersion，不誤判衝突。
// - 編輯中且 server 欄位真的被改：保留舊 baseVersion，存檔時擋下。
export type VersionSyncAction = "sync-form" | "sync-version" | "keep";

export function decideVersionSync(args: {
  dirty: boolean;
  serverKey: string;
  baseServerKey: string;
}): VersionSyncAction {
  if (!args.dirty) return "sync-form";
  if (args.serverKey === args.baseServerKey) return "sync-version";
  return "keep";
}

/** 真衝突（欄位被他人改）才顯示橫幅，避免上傳遞增 version 時閃現。 */
export function hasRealConflict(args: {
  dirty: boolean;
  serverVersion: number;
  baseVersion: number;
  serverKey: string;
  baseServerKey: string;
}): boolean {
  return (
    args.dirty &&
    args.serverVersion !== args.baseVersion &&
    args.serverKey !== args.baseServerKey
  );
}
