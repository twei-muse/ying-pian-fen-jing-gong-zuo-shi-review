import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ClipboardPaste, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { fileToBase64 } from "@hatch/space-sdk/client";

export interface ProcessedImage {
  dataBase64: string;
  mimeType: string;
}

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** 小圖直接送出；大圖先在瀏覽器縮到最長邊 1600px 再送，避免上傳過大。 */
export async function processImageFile(file: File): Promise<ProcessedImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("這不是圖片檔，請選 JPG、PNG、WebP 或 GIF。");
  }
  if (ACCEPTED.includes(file.type) && file.size <= 2_500_000) {
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { dataBase64, mimeType };
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    throw new Error("讀不到這張圖片，請換 JPG 或 PNG 再試。");
  }
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("瀏覽器無法處理這張圖片，請換一張再試。");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.85),
  );
  if (!blob) throw new Error("瀏覽器無法處理這張圖片，請換一張再試。");
  const { dataBase64, mimeType } = await fileToBase64(
    new File([blob], "image.jpg", { type: "image/jpeg" }),
  );
  return { dataBase64, mimeType };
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
}: ImageSlotProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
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
