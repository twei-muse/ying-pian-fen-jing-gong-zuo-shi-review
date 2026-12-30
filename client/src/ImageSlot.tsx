import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ClipboardPaste, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { fileToBase64 } from "@hatch/space-sdk/client";

export interface ProcessedImage {
  dataBase64: string;
  mimeType: string;
}

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_EDGE = 8000;
const MAX_PIXELS = 40_000_000;

/**
 * 上傳前處理：驗檔案大小與像素上限；小圖原檔送出。
 * 大圖縮到最長邊 1600px：PNG/WebP 轉 PNG 保留透明，JPEG 轉 JPEG；
 * GIF 為了保留動畫不轉檔（12MB 內原檔送出，超過請先壓縮）。
 */
export async function processImageFile(file: File): Promise<ProcessedImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("這不是圖片檔，請選 JPG、PNG、WebP 或 GIF。");
  }
  if (!ACCEPTED.includes(file.type)) {
    throw new Error("只支援 JPG、PNG、WebP、GIF，請先轉檔再上傳。");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("圖片檔太大（上限 25MB），請先壓縮或縮小後再上傳。");
  }
  // 先讀檔頭尺寸再解碼，超大圖不進解碼耗記憶體；檔頭解析不出直接拒絕。
  const headerDims = await readHeaderDimensions(file);
  if (!headerDims) {
    throw new Error("圖片檔頭損壞或尺寸無法驗證，請換一張完整的圖片再上傳。");
  }
  if (
    headerDims.w > MAX_EDGE ||
    headerDims.h > MAX_EDGE ||
    headerDims.w * headerDims.h > MAX_PIXELS
  ) {
    throw new Error(
      `圖片像素太大（${headerDims.w}×${headerDims.h}，上限長邊 ${MAX_EDGE}px／共 4000 萬像素），請縮小後再上傳。`,
    );
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    throw new Error("讀不到這張圖片（內容可能損壞或格式不符），請換 JPG 或 PNG 再試。");
  }
  const { width, height } = bitmap;
  // EXIF 方向旋轉的合法 JPEG 解碼後寬高互換，允許互換比對。
  const dimsMatch =
    (width === headerDims.w && height === headerDims.h) ||
    (file.type === "image/jpeg" && width === headerDims.h && height === headerDims.w);
  if (!dimsMatch) {
    bitmap.close();
    throw new Error("圖片檔頭尺寸與實際解碼尺寸不一致，請換一張完整的圖片再上傳。");
  }
  if (file.type === "image/gif") {
    // 驗全部幀：後續幀損壞也拒絕（瀏覽器支援 ImageDecoder 時）。
    const Decoder = (window as unknown as { ImageDecoder?: unknown }).ImageDecoder as
      | (new (init: { data: ArrayBuffer; type: string }) => {
          tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
          decode: (opts: { frameIndex: number }) => Promise<unknown>;
          close: () => void;
        })
      | undefined;
    if (Decoder) {
      const decoder = new Decoder({ data: await file.arrayBuffer(), type: "image/gif" });
      try {
        await decoder.tracks.ready;
        const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 1;
        for (let i = 0; i < frameCount; i++) {
          await decoder.decode({ frameIndex: i });
        }
      } catch {
        bitmap.close();
        throw new Error("GIF 有損壞的影格，請換一張完整的 GIF 再上傳。");
      } finally {
        decoder.close();
      }
    }
  }
  if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
    bitmap.close();
    throw new Error(
      `圖片像素太大（${width}×${height}，上限長邊 ${MAX_EDGE}px／共 4000 萬像素），請縮小後再上傳。`,
    );
  }
  if (file.size <= 2_500_000) {
    bitmap.close();
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { dataBase64, mimeType };
  }
  if (file.type === "image/gif") {
    bitmap.close();
    if (file.size > 12 * 1024 * 1024) {
      throw new Error("GIF 太大（上限 12MB），為了保留動畫不會自動轉檔，請先壓縮後再上傳。");
    }
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { dataBase64, mimeType };
  }
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("瀏覽器無法處理這張圖片，請換一張再試。");
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // PNG/WebP 可能有透明背景，轉 PNG 保留；JPEG 維持 JPEG。
  const keepAlpha = file.type === "image/png" || file.type === "image/webp";
  const outType = keepAlpha ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, outType, 0.85),
  );
  if (!blob) throw new Error("瀏覽器無法處理這張圖片，請換一張再試。");
  const { dataBase64, mimeType } = await fileToBase64(
    new File([blob], keepAlpha ? "image.png" : "image.jpg", { type: outType }),
  );
  return { dataBase64, mimeType };
}

/** 只讀檔頭解析寬高（不解碼整張圖）。 */
async function readHeaderDimensions(file: File): Promise<{ w: number; h: number } | null> {
  const buf = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
  const u16le = (o: number) => (buf[o] ?? 0) | ((buf[o + 1] ?? 0) << 8);
  const u16be = (o: number) => ((buf[o] ?? 0) << 8) | (buf[o + 1] ?? 0);
  const u32be = (o: number) =>
    (((buf[o] ?? 0) << 24) | ((buf[o + 1] ?? 0) << 16) | ((buf[o + 2] ?? 0) << 8) | (buf[o + 3] ?? 0)) >>> 0;
  if (file.type === "image/png" && buf.length >= 24) {
    return { w: u32be(16), h: u32be(20) };
  }
  if (file.type === "image/gif" && buf.length >= 10) {
    return { w: u16le(6), h: u16le(8) };
  }
  if (file.type === "image/webp" && buf.length >= 30) {
    const kind = String.fromCharCode(buf[12] ?? 0, buf[13] ?? 0, buf[14] ?? 0, buf[15] ?? 0);
    if (kind === "VP8X") {
      return {
        w: 1 + ((buf[24] ?? 0) | ((buf[25] ?? 0) << 8) | ((buf[26] ?? 0) << 16)),
        h: 1 + ((buf[27] ?? 0) | ((buf[28] ?? 0) << 8) | ((buf[29] ?? 0) << 16)),
      };
    }
    if (kind === "VP8L" && buf.length >= 25) {
      const bits = (buf[21] ?? 0) | ((buf[22] ?? 0) << 8) | ((buf[23] ?? 0) << 16) | ((buf[24] ?? 0) << 24);
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (kind === "VP8 ") {
      return { w: u16le(26) & 0x3fff, h: u16le(28) & 0x3fff };
    }
    return null;
  }
  if (file.type === "image/jpeg") {
    // 分段掃描：逐段讀 segment header 並跳過中繼資料，不受前 256KB 限制，
    // 大 EXIF/縮圖的合法 JPEG 也找得到 SOF。
    let o = 2;
    for (let seg = 0; seg < 1000 && o + 4 <= file.size; seg++) {
      const head = new Uint8Array(await file.slice(o, o + 9).arrayBuffer());
      if (head[0] !== 0xff) return null;
      const marker = head[1] ?? 0;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const h = ((head[5] ?? 0) << 8) | (head[6] ?? 0);
        const w = ((head[7] ?? 0) << 8) | (head[8] ?? 0);
        return { w, h };
      }
      if (marker === 0xda) return null; // SOS 前沒找到 SOF
      const len = ((head[2] ?? 0) << 8) | (head[3] ?? 0);
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  return null;
}

interface ImageSlotProps {
  title: string;
  badge: string;
  badgeTone: "amber" | "teal" | "neutral";
  imageUrl: string | null;
  uploading: boolean;
  onUpload: (image: ProcessedImage) => void;
  onRemove: () => void;
  compact?: boolean;
  readOnly?: boolean;
}

export function ImageSlot({
  title,
  badge,
  badgeTone,
  imageUrl,
  uploading,
  onUpload,
  onRemove,
  compact = false,
  readOnly = false,
}: ImageSlotProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  const handleFile = async (file: File | undefined | null) => {
    if (!file || readOnly) return;
    setError("");
    try {
      onUpload(await processImageFile(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "圖片處理失敗，請換一張再試。");
    }
  };

  const handlePasteButton = async () => {
    setError("");
    try {
      if (!navigator.clipboard?.read) throw new Error("unsupported");
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          const blob = await item.getType(type);
          await handleFile(new File([blob], "pasted-image", { type }));
          return;
        }
      }
      setError("剪貼簿裡沒有圖片，先複製一張圖再按貼上，或改用上傳。");
    } catch {
      setError("瀏覽器擋住了剪貼簿讀取，請改用「上傳圖片」選檔，或點此區後按 Ctrl+V 貼上。");
    }
  };

  const handlePasteEvent = (event: ClipboardEvent) => {
    const file = Array.from(event.clipboardData.files).find((f) =>
      f.type.startsWith("image/"),
    );
    if (file) {
      event.preventDefault();
      void handleFile(file);
    }
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files[0]);
  };

  const badgeClass =
    badgeTone === "teal"
      ? "bg-[var(--teal-soft)] text-[var(--teal)]"
      : badgeTone === "amber"
        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
        : "bg-[var(--surface-2)] text-[var(--dim)]";

  return (
    <div
      tabIndex={0}
      role="group"
      aria-label={`${title}（可拖放或貼上圖片）`}
      onPaste={handlePasteEvent}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`rounded-[var(--radius)] border-2 border-dashed p-3 outline-none transition-colors focus:border-[var(--accent)] ${
        dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-[var(--text)]">{title}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${badgeClass}`}>{badge}</span>
      </div>

      {imageUrl ? (
        <img
          src={imageUrl}
          alt={title}
          className={`mt-3 w-full rounded-lg object-contain ${compact ? "max-h-48" : "max-h-80"} bg-[var(--surface-2)]`}
        />
      ) : (
        <div
          className={`mt-3 flex flex-col items-center justify-center gap-1 rounded-lg bg-[var(--surface-2)] px-3 text-center text-sm text-[var(--dim)] ${compact ? "py-6" : "py-10"}`}
        >
          <ImagePlus className="h-6 w-6" aria-hidden />
          <span>尚無圖片</span>
          <span className="text-xs">可上傳、拖放，或點此區後按 Ctrl+V 貼上</span>
        </div>
      )}

      {!readOnly && (
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          aria-label={`上傳${title}`}
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Upload className="h-4 w-4" aria-hidden />
          )}
          {imageUrl ? "換一張" : "上傳圖片"}
        </button>
        <button
          type="button"
          aria-label={`貼上圖片到${title}`}
          disabled={uploading}
          onClick={() => void handlePasteButton()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--text)] disabled:opacity-50"
        >
          <ClipboardPaste className="h-4 w-4" aria-hidden />
          貼上圖片
        </button>
        {imageUrl && (
          <button
            type="button"
            aria-label={`移除${title}`}
            disabled={uploading}
            onClick={onRemove}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--danger)] disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
            移除
          </button>
        )}
      </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        aria-label={`選擇${title}檔案`}
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
