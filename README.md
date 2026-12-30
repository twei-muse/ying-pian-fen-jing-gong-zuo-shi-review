# 影片分鏡工作室（ying-pian-fen-jing-gong-zuo-shi）

Muse TypeScript 空間（ts-space）。AI 影片生成前的前製分鏡工具：先用 3×3 九宮格分鏡確認構圖、表情、動作，確認後一鍵複製整份生成提示詞，貼給 AI 生成影片。繁體中文介面、手機優先（390px 無橫向溢出）、專案與分鏡資料保存在空間資料庫，重新載入後還在。

- 專案管理：列表顯示標題、風格、總時長、狀態（分鏡確認中／已確認／生成中／完成）、已填格數（例如 9/9），最近更新在前；新增專案自動產生 9 格空白分鏡；刪除前跳確認框，說明會連同 9 格分鏡和上傳圖片一起刪除、不可復原。
- 專案欄位：標題、風格、總時長（秒）、畫面比例、狀態、開頭標題卡、開始／轉折／落點、結尾道具、全片不能變的、備註。
- 3×3 九宮格分鏡：每專案固定 9 格，逐格編輯鏡號、時間段、構圖／景別、運鏡、動作（每格只寫一個變化）、接續上一格、速度（距離＋時間）、本格不能變的、台詞（說話者／內容／畫內／畫外／無台詞）、不說話者、音效／字幕、本格提示詞（可單格一鍵複製）、本格畫面圖（可上傳預覽）。
- 台詞表：自動彙整 9 格台詞（格號、說話者、畫內／畫外、台詞內容、不說話者），無台詞的格子也列出並寫「無台詞」＋不說話者狀態。
- 八條固定提醒常駐顯示在專案頁（先九宮格確認、九宮格圖只確認用、先定開始／轉折／落點、每格一個變化、速度寫距離＋時間、台詞另列表、上一格結束姿勢＝下一格開始條件、發現錯誤先回報）。
- 圖片：九宮格分鏡圖（標示「只確認用，不拿來生成」）與乾淨關鍵畫面（標示「生成用」）可上傳／貼上／拖放，每格畫面圖可上傳預覽；圖片可移除；貼上被瀏覽器擋剪貼簿權限時提示改用上傳。
- 一鍵複製整份生成提示詞：彙整標題、風格、總時長、畫面比例、開頭標題卡、開始／轉折／落點、結尾道具、全片不能變的、完整八條固定規則、逐格分鏡、台詞表、備註，最後一行提醒「發現錯誤先回報給我，未經我確認不要自行修改或重跑。」
- 內建範例專案「哥吉虎大戰金剛肚」（真實風、約 15 秒、狀態完成、9/9 格填滿、全片無對白），打開即可照欄位格式理解用法；範例種子資料在 `server/src/example.ts`。

## 目錄結構

```
ying-pian-fen-jing-gong-zuo-shi/
├── space.json          # 空間中繼資料（名稱、slug、runtime、入口）
├── package.json        # 相依套件與 build/typecheck scripts（bun）
├── bun.lock            # 相依版本鎖定
├── bunfig.toml
├── tsconfig.base.json
├── AGENTS.md           # 本空間的建置/維護說明（給 builder agent）
├── DATA-PLAN.md        # 資料來源說明（無外部資料，內容由使用者輸入）
├── client/             # React 前端（App.tsx 主畫面、ImageSlot.tsx 圖片欄位、prompt.ts 提示詞彙整、versionSync.ts 版本同步）
├── server/src/         # server actions（actions.ts）、範例種子（example.ts）、資料表 schema（schema.ts）、blob 清理掃描（blobCleanupScan.ts）
├── tests/              # bun test（版本同步、blob 清理分頁掃描）
└── drizzle/            # Drizzle SQL migrations
```

## 安裝／執行

這是 Muse 的 TypeScript 空間（ts-space），不是獨立網站；正式運行由 Muse 平台負責：原始碼放在 Muse 主機的 `~/workspace/ts-spaces/ying-pian-fen-jing-gong-zuo-shi/`，平台建置後在 Muse App 的空間分頁開啟，server actions 也由平台執行。

本機檢視/型別檢查（需要 bun；`@hatch/space-sdk` 是 Muse 主機上的本機套件，離開 Muse 主機無法完整安裝）：

```bash
bun install
bun run typecheck
```

不要手動 `bun run build` 發布；建置與發布走 Muse 的 web artifact 工具（見 `AGENTS.md`）。

## 使用方式

在 Muse App 開啟「影片分鏡工作室」空間：先看範例專案理解欄位，或新增專案（自動產生 9 格），填專案欄位與開始／轉折／落點，逐格填分鏡，上傳九宮格分鏡圖確認構圖、另放乾淨關鍵畫面供生成，確認後按「複製整份生成提示詞」貼給 AI 生成影片；單格提示詞也可單獨複製。

## 需要的設定與環境

- 無外部 API、無金鑰、無環境變數：專案、9 格分鏡與上傳圖片存在空間自己的 SQLite 資料庫。
- 技術棧：React 19＋TypeScript 前端、Muse space SDK server actions、Drizzle＋SQLite 資料庫、bun 建置。相依套件見 `package.json`。

## 注意事項

- 九宮格分鏡圖只給確認用，生成時用乾淨單張關鍵畫面，避免格線、文字混入生成結果。
- 刪除專案會連同 9 格分鏡與上傳圖片一起刪除、不可復原，刪除前有確認框。
- 本 repo 只含空間原始碼與內建範例種子，不含使用者建立的專案、上傳圖片或任何憑證。
- 修改本空間請走 Muse 的 web artifact 建置流程，不要手改建置產物（見 `AGENTS.md`）。

## 未包含

- `node_modules/`（可 `bun install` 重裝）、`app.db*`（空間資料庫，含使用者專案與圖片，不推送）、`icon.webp`、`client/dist*`、`server/dist`、`.space-build*/`、`.harness/`、`audits/`、`.xmds-icon`、`*.tsbuildinfo*`。

## 相依限制（SB-14）

`package.json` 有兩個本機絕對路徑相依：

- `@hatch/space-sdk`: `file:/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`
- `lucide-react`: `file:/home/hatch/workspace/space-deps/.../lucide-react-*.tgz`

這兩個路徑只存在於原 Muse 主機。把 repo clone 到其他機器時，`bun install` 會因找不到 tgz 而失敗，**離開原主機不可直接重現建置**。要在其他環境重建，需先把這兩個相依換成可攜版本（npm registry 版本或隨 repo 附上的 tgz），其餘相依（react、@tanstack/react-query、drizzle-orm、zod、tailwindcss）皆為 registry 版本。

## 行為備註

- 範例專案「哥吉虎大戰金剛肚」只種一次；刪除後不會補回。
- 寫入只允許 owner 或 edit 角色；view/use 分享者唯讀（server 檢查）。
- 「已填格」標準：時間段、構圖、運鏡、動作、接續上一格、速度、
  本格不能變的齊全，且台詞完整（無台詞需寫不說話者；畫內/畫外需
  說話者＋台詞）。
- 表單存檔帶版本號做衝突檢查；同時編輯不會互覆蓋，會提示重新載入。
- 全新資料庫若由唯讀（view/use）分享者先開啟，範例專案不會種入
  （種子是寫入，唯讀者不觸發）；等 owner 或 edit 角色第一次開啟列表
  時才自動種入，之後所有人看得到。
- migration 清理重複／位置非法／孤兒分鏡格時，被刪格的圖片會記錄到
  blob_cleanup 待清理清單自動重試刪除；格數不足 9 格的既有專案會在
  migration 與開啟列表／詳情時自動補齊缺格，不動既有內容。
- 整份生成提示詞每個欄位都輸出，空欄寫（未填），備註段落不省略；
  固定規則為完整八條。
- 無 viewer 的呼叫一律拒絕寫入；owner 在頁面上操作必帶 viewer，
  正常流程不受影響。
- 唯讀（view/use）開啟格數不足的專案不會自動補格（補格是寫入），
  頁面會提示；owner/edit 開啟列表或詳情時自動補齊到 9 格。
- 圖片驗證：client 上傳前完整解碼（createImageBitmap）＋檔頭尺寸檢查，
  server 驗 magic bytes、結構完整性（PNG chunk/IDAT/IEND、JPEG SOS/EOI、
  GIF trailer、WebP RIFF 長度）與尺寸上限；server 不做完整像素解碼，
  這是明確限制。
- 清理圖片失敗不會讓已成功的換圖/刪除顯示失敗，會以待清理數量提示
  並在之後的寫入自動重試；刪除專案會分頁掃描清理全部圖片。

- 上傳／移除圖片後表單版本會同步，接著編輯存檔不會誤判衝突；真雙裝置同時編輯仍會被版本檢查擋下。

## 固定規則與權限（現行行為）

- 固定規則為完整八條：先做 3×3 九宮格確認；九宮格圖
  只確認用、生成用乾淨關鍵畫面；先定開始／轉折／落點、結尾道具開頭
  放好；每格一個變化、不能變的全片一致；速度寫距離＋時間、加速前
  停頓；台詞另列表、不說話者閉嘴；上一格結束姿勢是下一格開始條件；
  發現錯誤先回報、未確認不自行修改或重跑。
- 寫入只允許 owner 或 edit 角色；無 viewer 的呼叫一律拒絕寫入，
  view/use 分享者唯讀。
- 刪除專案掃描清理若整頁刪除失敗無法推進分頁，會記錄掃描未完成，
  之後的寫入自動重新掃描該專案圖片範圍，不漏孤兒檔案。
- 圖片深驗證：server 驗 PNG chunk CRC 與 IDAT inflate 後尺寸、JPEG
  segment/entropy 掃描到 EOI、GIF block 結構、WebP chunk 結構；
  client 解碼前查檔頭尺寸、解碼後比對一致，GIF 以 ImageDecoder
  驗全部幀（不支援的瀏覽器由 server GIF 結構驗證把關）。server
  不做完整像素解碼，這是明確限制。
- 刪除掃描超過輪次上限會記錄掃描未完成並自動重掃；清理記錄寫入
  失敗改記重掃範圍補救，換圖/移除舊圖失敗也納入重掃。
- GIF 後續幀由 server LZW 解碼驗證把關，不依賴瀏覽器 ImageDecoder。
- 未實測範圍：owner 三情境實機流程（測試環境無 viewer），以等效整合測試證明版本同步邏輯。
- 清理重掃只刪未被引用的圖片；專案存在時九宮格/關鍵畫面/各格圖
  全部保留，專案已刪除才清全部孤兒（SB5-01）。第一頁全是使用中
  圖片時保留重掃記錄，之後再掃，不誤刪活圖。
- PNG inflate 串流計數設輸出上限、先查尺寸上限再解壓；EXIF 方向
  旋轉的合法 JPEG 允許寬高互換比對；標題卡／開始／轉折等欄位
  server 與表單 trim 一致，避免誤判衝突。

- W-SB6 清理掃描改以 grid-/keyframe-/shot- 子前綴分區掃描，第一頁
  全活圖時後頁孤兒仍掃得到；刪除前再查引用、新 blob 有 5 分鐘寬限期，
  個別 key 待清理刪除前同樣查引用；GIF 驗證改 typed array 並設總幀數
  與總像素上限。未實測：平台 list 真實分頁、故障注入、owner 實機。

- W-SB7 清理掃描再細分 shot-<shotId>- 分區（每區至多一張活圖，list
  頁再小也能推進，舊命名孤兒仍由根掃描涵蓋）；掃描有跳過時回報真實
  刪除失敗數、不提前清除 scan 列；head 失敗無法確認建立時間時跳過保留
  重掃、不直接刪；GIF 超過 200 幀或總像素上限時錯誤訊息明示上限與
  目前數值，與檔案損壞區分。未實測：平台 list 真實分頁、owner 實機。

- W-SB8 清理成本與邊界說明：無待清理列時不掃描；有 scan 待清理時
  先根 list 一次，只掃有列出 key 的分區，根 list 達 50 筆（可能分頁
  截斷）才全分區掃描。專案刪除後 shot id 大於 9 的孤兒靠 shot- 根
  掃描清理，刪除失敗會保留 scan 待清理列重掃推進；平台 list 真實
  分頁行為未實測（以分頁模擬測試驗證）。head 回 null 表示 blob 不
  存在，直接刪除視為已清理；head 拋錯表示無法確認建立時間，跳過
  保留重掃，兩者區別在此明定。GIF 單幀超限與總量超限錯誤訊息
  一致明示上限。未實測：平台 list 真實分頁、owner 實機。

- W-SB9 清理成本與邊界說明（新版）：無待清理列時不掃描；有 scan
  待清理時先根 list 一次，只掃有列出 key 的分區，根 list 達 12 筆
  （超過活圖上限 11，可能分頁截斷）全分區掃描，根掃描共用同一次
  list 結果、不重複 list。專案刪除後 shot id 大於 9 的孤兒靠 shot-
  根掃描清理，刪除失敗會保留 scan 待清理列重掃推進；平台 list
  真實分頁行為未實測（以分頁模擬測試驗證）。掃描中 head 回 null
  （list 有、head 無，不一致）跳過保留一輪再確認；個別待清理 key
  head 回 null 表示不存在，刪除視為已清理；head 拋錯無法確認建立
  時間，跳過保留重掃。GIF 與其他格式超限錯誤訊息一致明示上限與
  實際值。未實測：平台 list 真實分頁、owner 實機、超限訊息未逐
  格式以真圖觸發。

- W-SB10 清理成本與邊界說明（新版）：無待清理列時不掃描；有 scan
  待清理就全分區掃描，不依賴根 list 門檻（根 list 頁再小也不漏
  後頁分區孤兒），成本由「無待清理列不掃描」控制，根掃描共用
  同一次 list 結果。掃描期間新產生的孤兒由下一輪清理（可接受，
  根掃描本身會重複 list 至空）。scan 列 attempts 達 10 次（長期
  list/head 不一致）時，轉為個別 key 待清理列後清除 scan 列，
  不無限保留；list 失敗則保留 scan 列重試、不遺失。專案刪除後
  shot id 大於 9 的孤兒靠 shot- 根掃描清理；平台 list 真實分頁
  行為未實測（以分頁模擬測試驗證）。掃描中 head 回 null 跳過
  保留一輪再確認；個別待清理 key head 回 null 表示不存在，刪除
  視為已清理；head 拋錯跳過保留重掃。PNG／JPEG／GIF／WebP 超限
  錯誤訊息一致明示格式、長邊與像素上限與實際尺寸，並以四格式
  合成檔頭測試逐格式觸發驗證。未實測：平台 list 真實分頁、
  owner 實機上傳／換圖／編輯存檔。
