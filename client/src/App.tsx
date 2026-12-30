import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, useSpaceViewer } from "@hatch/space-sdk/client";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clapperboard,
  Copy,
  Eye,
  Film,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { ImageSlot, type ProcessedImage } from "./ImageSlot";
import { decideVersionSync, hasRealConflict } from "./versionSync";
import {
  FIXED_RULES,
  buildFullPrompt,
  buildShotPrompt,
  dialogueSummary,
  type ProjectDetail,
  type Shot,
} from "./prompt";

type ProjectSummary = ApiResponse<typeof api, "listProjects">["projects"][number];
const STATUSES = ["分鏡確認中", "已確認", "生成中", "完成"] as const;
type Status = (typeof STATUSES)[number];

const STATUS_STYLE: Record<Status, string> = {
  分鏡確認中: "bg-[var(--accent-soft)] text-[var(--accent)]",
  已確認: "bg-[var(--teal-soft)] text-[var(--teal)]",
  生成中: "bg-[var(--surface-2)] text-[var(--text)]",
  完成: "bg-[var(--teal)] text-white",
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

interface Toast {
  text: string;
  tone: "ok" | "error";
}

export function App() {
  const [view, setView] = useState<{ name: "list" } | { name: "detail"; id: number }>({
    name: "list",
  });
  const viewer = useSpaceViewer();
  // 寫入只允許 owner/edit（server 也會檢查）；view/use 分享者唯讀。
  const readOnly = viewer == null || (!viewer.you.owner && viewer.you.role !== "edit");
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (text: string, tone: "ok" | "error" = "ok") => {
    setToast({ text, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {view.name === "list" ? (
        <ProjectList
          onOpen={(id) => setView({ name: "detail", id })}
          showToast={showToast}
          readOnly={readOnly}
        />
      ) : (
        <ProjectDetailView
          key={view.id}
          projectId={view.id}
          onBack={() => setView({ name: "list" })}
          showToast={showToast}
          readOnly={readOnly}
        />
      )}
      {toast && (
        <div
          role="status"
          className={`fixed inset-x-4 bottom-24 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-center text-sm font-medium shadow-lg ${
            toast.tone === "error"
              ? "bg-[var(--danger)] text-white"
              : "bg-[var(--text)] text-[var(--bg)]"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

/* ---------------- 專案列表 ---------------- */

function ProjectList({
  onOpen,
  showToast,
  readOnly,
}: {
  onOpen: (id: number) => void;
  showToast: (text: string, tone?: "ok" | "error") => void;
  readOnly: boolean;
}) {
  const [filter, setFilter] = useState<Status | "全部">("全部");
  const [createOpen, setCreateOpen] = useState(false);
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects({}),
  });

  const all = projects.data?.projects ?? [];
  const shown = filter === "全部" ? all : all.filter((p) => p.status === filter);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-10">
      <div className="clapper-stripes -mx-4 h-3" aria-hidden />
      <div className="flex flex-wrap items-end justify-between gap-3 pt-5">
        <div>
          <h1 className="font-serif text-2xl font-black">分鏡專案</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">
            先用 3×3 九宮格確認構圖、表情、動作，再複製提示詞生成影片。
          </p>
        </div>
        {!readOnly && (
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]"
        >
          <Plus className="h-5 w-5" aria-hidden />
          新增專案
        </button>
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="依狀態篩選">
        {(["全部", ...STATUSES] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={filter === s}
            onClick={() => setFilter(s)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
              filter === s
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {projects.isPending && (
        <p className="flex items-center gap-2 py-16 text-[var(--dim)]">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> 載入專案中…
        </p>
      )}
      {projects.error && (
        <div className="py-16 text-center">
          <p className="text-[var(--danger)]">專案載入失敗，請檢查連線後再試。</p>
          <button
            type="button"
            onClick={() => void projects.refetch()}
            className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-medium"
          >
            重新載入
          </button>
        </div>
      )}
      {projects.data && shown.length === 0 && (
        <div className="py-16 text-center text-[var(--dim)]">
          <Clapperboard className="mx-auto h-10 w-10" aria-hidden />
          <p className="mt-3">
            {all.length === 0
              ? readOnly
                ? "還沒有專案。"
                : "還沒有專案，按「新增專案」開始第一支影片的分鏡。"
              : `沒有「${filter}」狀態的專案。`}
          </p>
        </div>
      )}

      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((p) => (
          <li key={p.id}>
            <ProjectCard project={p} onOpen={() => onOpen(p.id)} />
          </li>
        ))}
      </ul>

      {createOpen && (
        <CreateProjectDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            showToast("專案已建立，9 格空白分鏡準備好了。");
            onOpen(id);
          }}
          showToast={showToast}
        />
      )}
    </main>
  );
}

function ProjectCard({
  project,
  onOpen,
}: {
  project: ProjectSummary;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`開啟專案：${project.title}`}
      className="block w-full overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] text-left shadow-sm"
    >
      {project.gridImageUrl ? (
        <img
          src={project.gridImageUrl}
          alt={`${project.title} 九宮格分鏡圖`}
          className="aspect-[16/9] w-full object-cover"
        />
      ) : (
        <div className="grid aspect-[16/9] grid-cols-3 grid-rows-3 gap-px bg-[var(--border)]" aria-hidden>
          {Array.from({ length: 9 }, (_, i) => (
            <div
              key={i}
              className="flex items-center justify-center bg-[var(--surface-2)] font-serif text-sm font-bold text-[var(--dim)]"
            >
              {i + 1}
            </div>
          ))}
        </div>
      )}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 font-serif text-lg font-bold leading-snug [overflow-wrap:anywhere]">{project.title}</span>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_STYLE[project.status]}`}
          >
            {project.status}
          </span>
        </div>
        <p className="mt-1.5 text-sm text-[var(--dim)] [overflow-wrap:anywhere]">
          {[
            project.style || "未填風格",
            project.durationSec != null ? `${project.durationSec} 秒` : null,
            project.aspectRatio || null,
            project.isExample ? "範例" : null,
          ]
            .filter(Boolean)
            .join("・")}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <div
            className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]"
            role="img"
            aria-label={`已填 ${project.filledCount} 格，共 9 格`}
          >
            <div
              className="h-full rounded-full bg-[var(--accent)]"
              style={{ width: `${(project.filledCount / 9) * 100}%` }}
            />
          </div>
          <span className="text-sm font-bold tabular-nums">{project.filledCount}/9 格</span>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">更新：{formatDate(project.updatedAt)}</p>
      </div>
    </button>
  );
}

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-bold">{title}</h2>
          <button
            type="button"
            aria-label="關閉"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] p-1.5"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] placeholder:text-[var(--dim)]";
const labelClass = "mb-1 block text-sm font-bold";

function CreateProjectDialog({
  onClose,
  onCreated,
  showToast,
}: {
  onClose: () => void;
  onCreated: (id: number) => void;
  showToast: (text: string, tone?: "ok" | "error") => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [style, setStyle] = useState("");
  const [duration, setDuration] = useState("");
  const [aspect, setAspect] = useState("16:9");
  const [status, setStatus] = useState<Status>("分鏡確認中");
  const [titleError, setTitleError] = useState("");

  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        title: title.trim(),
        style: style.trim(),
        durationSec: duration.trim() ? Number(duration) : null,
        aspectRatio: aspect.trim(),
        status,
        titleCard: "",
        storyStart: "",
        storyTurn: "",
        storyEnd: "",
        endingProps: "",
        invariants: "",
        notes: "",
      }),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      onCreated(id);
    },
    onError: (e) => showToast(e instanceof Error ? e.message : "新增專案失敗，請再試一次。", "error"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTitleError("請先輸入專案標題。");
      return;
    }
    if (duration.trim() && !(Number(duration) > 0)) {
      showToast("總時長請填大於 0 的秒數，或留空。", "error");
      return;
    }
    create.mutate();
  };

  return (
    <Dialog title="新增專案" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="new-title" className={labelClass}>
            標題 *
          </label>
          <input
            id="new-title"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setTitleError("");
            }}
            placeholder="例如：貓咪怪獸大戰"
            {...FIELDS.createProject.title}
            required={false}
            className={inputClass}
          />
          {titleError && (
            <p role="alert" className="mt-1 text-sm text-[var(--danger)]">
              {titleError}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="new-style" className={labelClass}>
              風格
            </label>
            <input
              id="new-style"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              placeholder="卡通風／真實風／動畫風"
              list="style-suggestions"
              {...FIELDS.createProject.style}
              className={inputClass}
            />
            <datalist id="style-suggestions">
              <option value="卡通風" />
              <option value="真實風" />
              <option value="動畫風" />
            </datalist>
          </div>
          <div>
            <label htmlFor="new-duration" className={labelClass}>
              總時長（秒）
            </label>
            <input
              id="new-duration"
              type="number"
              inputMode="decimal"
              step="0.5"
              {...FIELDS.createProject.durationSec}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="15"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="new-aspect" className={labelClass}>
              畫面比例
            </label>
            <input
              id="new-aspect"
              value={aspect}
              onChange={(e) => setAspect(e.target.value)}
              list="aspect-suggestions"
              {...FIELDS.createProject.aspectRatio}
              className={inputClass}
            />
            <datalist id="aspect-suggestions">
              <option value="16:9" />
              <option value="9:16" />
              <option value="1:1" />
              <option value="4:3" />
            </datalist>
          </div>
          <div>
            <label htmlFor="new-status" className={labelClass}>
              狀態
            </label>
            <select
              id="new-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as Status)}
              className={inputClass}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-sm text-[var(--dim)]">建立後自動產生 9 格空白分鏡，其他欄位進專案再填。</p>
        <button
          type="submit"
          disabled={create.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {create.isPending && <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}
          建立專案
        </button>
      </form>
    </Dialog>
  );
}

/* ---------------- 專案詳情 ---------------- */

function ProjectDetailView({
  projectId,
  onBack,
  showToast,
  readOnly,
}: {
  projectId: number;
  onBack: () => void;
  showToast: (text: string, tone?: "ok" | "error") => void;
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => api.getProject({ id: projectId }),
  });
  const [openShotId, setOpenShotId] = useState<number | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const shotRefs = useRef(new Map<number, HTMLDivElement>());
  // 表單即時內容（含未儲存變更），整份提示詞以此組裝，不會複製到舊版。
  const [projectFormState, setProjectFormState] = useState<{
    form: ProjectForm;
    dirty: boolean;
  } | null>(null);
  const [shotFormStates, setShotFormStates] = useState<
    Record<number, { form: ShotForm; dirty: boolean }>
  >({});

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
  };

  const upload = useMutation({
    mutationFn: (args: {
      target: "grid" | "keyframe" | "shot";
      shotId: number | null;
      image: ProcessedImage;
    }) =>
      api.uploadImage({
        target: args.target,
        projectId,
        shotId: args.shotId,
        dataBase64: args.image.dataBase64,
        mimeType: args.image.mimeType,
      }),
    onSuccess: (r) => {
      invalidate();
      showToast(
        r.pendingCleanup >= 10
          ? `圖片已上傳；待清理圖片已累積 ${r.pendingCleanup} 筆異常偏多，之後會自動重試，請留意。`
          : r.pendingCleanup > 0
            ? "圖片已上傳；舊圖暫時刪不掉，已排入待清理，之後會自動重試。"
          : "圖片已上傳並保存。",
      );
    },
    onError: (e) =>
      showToast(e instanceof Error ? e.message : "圖片上傳失敗，請再試一次。", "error"),
  });

  const removeImage = useMutation({
    mutationFn: (args: { target: "grid" | "keyframe" | "shot"; shotId: number | null }) =>
      api.removeImage({ target: args.target, projectId, shotId: args.shotId }),
    onSuccess: (r) => {
      invalidate();
      showToast(
        r.pendingCleanup >= 10
          ? `圖片已移除；待清理圖片已累積 ${r.pendingCleanup} 筆異常偏多，之後會自動重試，請留意。`
          : r.pendingCleanup > 0
            ? "圖片已移除；檔案暫時刪不掉，已排入待清理，之後會自動重試。"
          : "圖片已移除。",
      );
    },
    onError: (e) =>
      showToast(e instanceof Error ? e.message : "移除圖片失敗，請再試一次。", "error"),
  });

  const deleteProject = useMutation({
    mutationFn: () => api.deleteProject({ id: projectId }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      showToast(
        r.pendingCleanup >= 10
          ? `專案已刪除；待清理圖片已累積 ${r.pendingCleanup} 筆異常偏多，之後會自動重試，請留意。`
          : r.pendingCleanup > 0
            ? "專案已刪除；部分圖片暫時刪不掉，已排入待清理，之後會自動重試。"
          : "專案已刪除。",
      );
      onBack();
    },
    onError: (e) =>
      showToast(e instanceof Error ? e.message : "刪除專案失敗，請再試一次。", "error"),
  });

  if (detail.isPending) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-16">
        <p className="flex items-center gap-2 text-[var(--dim)]">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> 載入專案中…
        </p>
      </main>
    );
  }
  if (detail.error || !detail.data) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-16 text-center">
        <p className="text-[var(--danger)]">專案載入失敗，可能已被刪除。</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-medium"
        >
          回專案列表
        </button>
      </main>
    );
  }

  const { project, shots } = detail.data;
  const mergedProject: ProjectDetail = projectFormState
    ? {
        ...project,
        title: projectFormState.form.title,
        style: projectFormState.form.style,
        durationSec: projectFormState.form.duration.trim()
          ? Number(projectFormState.form.duration) || null
          : null,
        aspectRatio: projectFormState.form.aspectRatio,
        status: projectFormState.form.status,
        titleCard: projectFormState.form.titleCard,
        storyStart: projectFormState.form.storyStart,
        storyTurn: projectFormState.form.storyTurn,
        storyEnd: projectFormState.form.storyEnd,
        endingProps: projectFormState.form.endingProps,
        invariants: projectFormState.form.invariants,
        notes: projectFormState.form.notes,
      }
    : project;
  const mergedShots: Shot[] = shots.map((shot) => {
    const state = shotFormStates[shot.id];
    return state ? { ...shot, ...state.form } : shot;
  });
  const anyDirty =
    (projectFormState?.dirty ?? false) ||
    Object.values(shotFormStates).some((state) => state.dirty);
  const fullPrompt = buildFullPrompt(mergedProject, mergedShots);

  const copyFull = async () => {
    const ok = await copyText(fullPrompt);
    showToast(
      ok
        ? anyDirty
          ? "整份提示詞已複製（包含未儲存的編輯內容）；記得按儲存保留修改。"
          : "整份生成提示詞已複製，貼給 AI 就可以生成。"
        : "複製被瀏覽器擋住了，請開「預覽提示詞」手動全選複製。",
      ok ? "ok" : "error",
    );
  };

  const jumpToShot = (shot: Shot) => {
    setOpenShotId(shot.id);
    requestAnimationFrame(() => {
      shotRefs.current.get(shot.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-32">
      <div className="clapper-stripes -mx-4 h-3" aria-hidden />
      <div className="pt-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          專案列表
        </button>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <h1 className="min-w-0 font-serif text-2xl font-black leading-tight [overflow-wrap:anywhere]">{project.title}</h1>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLE[project.status]}`}
          >
            {project.status}
          </span>
          {project.isExample && (
            <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-xs font-bold text-[var(--dim)]">
              範例
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-[var(--dim)] [overflow-wrap:anywhere]">
          {[
            project.style || "未填風格",
            project.durationSec != null ? `總時長 ${project.durationSec} 秒` : null,
            project.aspectRatio ? `比例 ${project.aspectRatio}` : null,
            `已填 ${project.filledCount}/9 格`,
          ]
            .filter(Boolean)
            .join("・")}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyFull()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]"
          >
            <Copy className="h-5 w-5" aria-hidden />
            複製整份生成提示詞
          </button>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-medium"
          >
            <Eye className="h-5 w-5" aria-hidden />
            預覽提示詞
          </button>
          {anyDirty && (
            <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-sm font-bold text-[var(--accent)]">
              有未儲存變更（複製會用目前表單內容）
            </span>
          )}
        </div>
      </div>

      {/* 固定提醒 */}
      <section
        aria-label="固定提醒"
        className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <h2 className="font-serif text-lg font-bold">固定提醒</h2>
        <ol className="mt-2 grid gap-x-6 gap-y-1.5 text-sm leading-relaxed md:grid-cols-2">
          {FIXED_RULES.map((rule, i) => (
            <li key={rule} className="flex gap-2">
              <span className="font-serif font-black text-[var(--accent)]">{i + 1}.</span>
              <span>{rule}</span>
            </li>
          ))}
        </ol>
      </section>

      <ProjectSettingsForm
        project={project}
        onSaved={invalidate}
        showToast={showToast}
        readOnly={readOnly}
        onFormChange={(form, dirty) => setProjectFormState({ form, dirty })}
      />

      {/* 圖片 */}
      <section aria-label="專案圖片" className="mt-8">
        <h2 className="font-serif text-xl font-bold">專案圖片</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <ImageSlot
            title="九宮格分鏡圖"
            badge="只確認用，不拿來生成"
            badgeTone="amber"
            imageUrl={project.gridImageUrl}
            uploading={upload.isPending}
            onUpload={(image) => upload.mutate({ target: "grid", shotId: null, image })}
            onRemove={() => removeImage.mutate({ target: "grid", shotId: null })}
            readOnly={readOnly}
          />
          <ImageSlot
            title="乾淨關鍵畫面"
            badge="生成用"
            badgeTone="teal"
            imageUrl={project.keyframeImageUrl}
            uploading={upload.isPending}
            onUpload={(image) => upload.mutate({ target: "keyframe", shotId: null, image })}
            onRemove={() => removeImage.mutate({ target: "keyframe", shotId: null })}
            readOnly={readOnly}
          />
        </div>
      </section>

      {/* 九宮格總覽 */}
      <section aria-label="3×3 九宮格總覽" className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-xl font-bold">3×3 九宮格分鏡</h2>
          <span className="text-sm text-[var(--dim)]">
            點任一格跳到該格編輯；「已填」＝時間段、構圖、運鏡、動作、接續、速度、不能變的與台詞都齊全
          </span>
        </div>
        {shots.length < 9 && (
          <p className="mt-2 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--accent)]">
            目前只有 {shots.length} 格（應為 9 格）。
            {readOnly
              ? "唯讀權限無法自動補格，請擁有者開啟一次列表或詳情即可自動補齊。"
              : "重新整理後會自動補齊缺格。"}
          </p>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2">
          {shots.map((shot) => (
            <button
              key={shot.id}
              type="button"
              onClick={() => jumpToShot(shot)}
              aria-label={`編輯第 ${shot.position} 格（${shot.shotLabel || `鏡${shot.position}`}）${shot.filled ? "，已填" : "，未填"}`}
              className={`relative aspect-[4/3] overflow-hidden rounded-lg border-2 text-left ${
                openShotId === shot.id
                  ? "border-[var(--accent)]"
                  : "border-[var(--border)]"
              } bg-[var(--surface)]`}
            >
              {shot.imageUrl ? (
                <img
                  src={shot.imageUrl}
                  alt={`第 ${shot.position} 格畫面圖`}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : null}
              <span
                className={`absolute inset-x-0 bottom-0 p-1.5 ${
                  shot.imageUrl ? "bg-black/60 text-white" : ""
                }`}
              >
                <span className="flex min-w-0 items-center gap-1 font-serif text-sm font-black [overflow-wrap:anywhere]">
                  {shot.shotLabel || `鏡${shot.position}`}
                  {shot.filled ? (
                    <Check className="h-3.5 w-3.5 text-[var(--teal)]" aria-hidden />
                  ) : (
                    <span className="text-xs font-normal text-[var(--dim)]">未填</span>
                  )}
                </span>
                {shot.timeRange && (
                  <span className="block text-xs tabular-nums opacity-80 [overflow-wrap:anywhere]">{shot.timeRange}</span>
                )}
                {!shot.imageUrl && shot.action && (
                  <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-[var(--dim)] [overflow-wrap:anywhere]">
                    {shot.action}
                  </span>
                )}
              </span>
              {!shot.imageUrl && !shot.action && (
                <span className="absolute inset-0 flex items-center justify-center font-serif text-3xl font-black text-[var(--border)]" aria-hidden>
                  {shot.position}
                </span>
              )}
            </button>
          ))}
        </div>
      </section>

      {/* 逐格編輯 */}
      <section aria-label="逐格編輯" className="mt-6 space-y-3">
        {shots.map((shot) => (
          <div
            key={shot.id}
            ref={(el) => {
              if (el) shotRefs.current.set(shot.id, el);
              else shotRefs.current.delete(shot.id);
            }}
            className="scroll-mt-4"
          >
            <ShotEditor
              project={project}
              shot={shot}
              open={openShotId === shot.id}
              onToggle={() => setOpenShotId(openShotId === shot.id ? null : shot.id)}
              onSaved={invalidate}
              showToast={showToast}
              uploading={upload.isPending}
              onUploadImage={(image) =>
                upload.mutate({ target: "shot", shotId: shot.id, image })
              }
              onRemoveImage={() => removeImage.mutate({ target: "shot", shotId: shot.id })}
              readOnly={readOnly}
              onFormChange={(form, dirty) =>
                setShotFormStates((prev) => ({ ...prev, [shot.id]: { form, dirty } }))
              }
            />
          </div>
        ))}
      </section>

      {/* 台詞表 */}
      <section aria-label="台詞表" className="mt-8">
        <h2 className="font-serif text-xl font-bold">台詞表</h2>
        <div className="mt-3 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <div className="hidden grid-cols-[64px_130px_80px_1fr_1fr] gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-2 text-sm font-bold md:grid">
            <span>格號</span>
            <span>說話者</span>
            <span>畫內／畫外</span>
            <span>台詞內容</span>
            <span>不說話者</span>
          </div>
          <ul>
            {mergedShots.map((shot) => (
              <li
                key={shot.id}
                className="grid gap-1 border-b border-[var(--border)] px-4 py-3 last:border-b-0 md:grid-cols-[64px_130px_80px_minmax(0,1fr)_minmax(0,1fr)] md:gap-3"
              >
                <span className="font-serif font-black">
                  格{shot.position}
                  <span className="ml-2 text-sm font-normal text-[var(--dim)] md:hidden">
                    {shot.dialogueType === "無台詞"
                      ? "無台詞"
                      : `${shot.dialogueSpeaker || "（未填說話者）"}・${shot.dialogueType}`}
                  </span>
                </span>
                <span className="hidden min-w-0 [overflow-wrap:anywhere] md:block">
                  {shot.dialogueType === "無台詞" ? "—" : shot.dialogueSpeaker || "（未填）"}
                </span>
                <span className="hidden md:block">{shot.dialogueType}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {shot.dialogueType === "無台詞"
                    ? "無台詞"
                    : shot.dialogueText || "（未填台詞）"}
                </span>
                <span className="min-w-0 text-sm text-[var(--dim)] [overflow-wrap:anywhere] md:text-base md:text-[var(--text)]">
                  {shot.silentActors || "（未填不說話者）"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 刪除 */}
      {!readOnly && (
      <section aria-label="刪除專案" className="mt-10 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] p-4">
        <h2 className="font-serif text-lg font-bold text-[var(--danger)]">刪除專案</h2>
        <p className="mt-1 text-sm">
          刪除後會連同 9 格分鏡和所有上傳圖片一起刪除，不可復原。
        </p>
        <button
          type="button"
          onClick={() => setDeleteOpen(true)}
          className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[var(--danger)] px-4 py-2.5 font-bold text-white"
        >
          <Trash2 className="h-5 w-5" aria-hidden />
          刪除這個專案
        </button>
      </section>
      )}

      {/* 底部固定複製列 */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-4 py-3">
          <span className="hidden text-sm text-[var(--dim)] sm:block">
            已填 {project.filledCount}/9 格
          </span>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 font-medium"
          >
            <Eye className="h-5 w-5" aria-hidden />
            預覽
          </button>
          <button
            type="button"
            onClick={() => void copyFull()}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]"
          >
            <Copy className="h-5 w-5" aria-hidden />
            複製整份生成提示詞
          </button>
        </div>
      </div>

      {previewOpen && (
        <Dialog title="整份生成提示詞預覽" onClose={() => setPreviewOpen(false)}>
          {anyDirty && (
            <p className="mb-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-sm font-medium text-[var(--accent)]">
              包含未儲存的編輯內容；複製會用目前表單版本，記得按儲存保留修改。
            </p>
          )}
          <textarea
            readOnly
            aria-label="整份生成提示詞內容"
            value={fullPrompt}
            rows={18}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-sm leading-relaxed"
            onFocus={(e) => e.target.select()}
          />
          <button
            type="button"
            onClick={() => void copyFull()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-bold text-[var(--on-accent)]"
          >
            <Copy className="h-5 w-5" aria-hidden />
            複製整份生成提示詞
          </button>
        </Dialog>
      )}

      {deleteOpen && (
        <Dialog title="確認刪除專案" onClose={() => setDeleteOpen(false)}>
          <p className="leading-relaxed">
            確定要刪除「<strong>{project.title}</strong>」嗎？
          </p>
          <p className="mt-2 leading-relaxed text-[var(--danger)]">
            會連同 9 格分鏡和所有上傳圖片（九宮格圖、關鍵畫面、每格畫面圖）一起刪除，不可復原。
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 font-bold"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleteProject.isPending}
              onClick={() => deleteProject.mutate()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--danger)] px-4 py-3 font-bold text-white disabled:opacity-50"
            >
              {deleteProject.isPending && (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
              )}
              確認刪除
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

/* ---------------- 表單小元件 ---------------- */

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  hint,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        className={`${inputClass} disabled:opacity-50`}
      />
      {hint && <p className="mt-1 text-xs text-[var(--dim)]">{hint}</p>}
    </div>
  );
}

function AreaField({
  id,
  label,
  value,
  onChange,
  placeholder,
  rows = 3,
  maxLength,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        maxLength={maxLength}
        className={`${inputClass} leading-relaxed`}
      />
      {hint && <p className="mt-1 text-xs text-[var(--dim)]">{hint}</p>}
    </div>
  );
}

function SaveBar({
  dirty,
  saving,
  onSave,
  label,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  label: string;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
      >
        {saving ? (
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        ) : (
          <Save className="h-5 w-5" aria-hidden />
        )}
        {label}
      </button>
      {dirty && <span className="text-sm font-medium text-[var(--accent)]">有未儲存變更</span>}
    </div>
  );
}

/* ---------------- 專案設定 ---------------- */

interface ProjectForm {
  title: string;
  style: string;
  duration: string;
  aspectRatio: string;
  status: Status;
  titleCard: string;
  storyStart: string;
  storyTurn: string;
  storyEnd: string;
  endingProps: string;
  invariants: string;
  notes: string;
}

function projectToForm(p: ProjectDetail): ProjectForm {
  return {
    title: p.title,
    style: p.style,
    duration: p.durationSec != null ? String(p.durationSec) : "",
    aspectRatio: p.aspectRatio,
    status: p.status,
    titleCard: p.titleCard,
    storyStart: p.storyStart,
    storyTurn: p.storyTurn,
    storyEnd: p.storyEnd,
    endingProps: p.endingProps,
    invariants: p.invariants,
    notes: p.notes,
  };
}

function ProjectSettingsForm({
  project,
  onSaved,
  showToast,
  readOnly,
  onFormChange,
}: {
  project: ProjectDetail;
  onSaved: () => void;
  showToast: (text: string, tone?: "ok" | "error") => void;
  readOnly: boolean;
  onFormChange: (form: ProjectForm, dirty: boolean) => void;
}) {
  const [form, setForm] = useState<ProjectForm>(() => projectToForm(project));
  const [dirty, setDirty] = useState(false);
  const [titleError, setTitleError] = useState("");
  const [baseVersion, setBaseVersion] = useState(project.version);
  const [conflict, setConflict] = useState(false);
  const baseServerKeyRef = useRef(JSON.stringify(projectToForm(project)));

  // 未編輯時跟著伺服器資料走。編輯中若只有 version 變、欄位與開始編輯時
  // 相同（例如自己上傳/移除圖片遞增 version），同步 baseVersion 不誤判衝突；
  // 欄位真的被其他裝置改了才保留舊 baseVersion，存檔時由 server 擋下。
  const serverForm = projectToForm(project);
  const serverKey = JSON.stringify(serverForm);
  useEffect(() => {
    const action = decideVersionSync({
      dirty,
      serverKey,
      baseServerKey: baseServerKeyRef.current,
    });
    if (action === "sync-form") {
      setForm(JSON.parse(serverKey) as ProjectForm);
      setBaseVersion(project.version);
      baseServerKeyRef.current = serverKey;
    } else if (action === "sync-version") {
      setBaseVersion(project.version);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey, dirty, project.version]);

  useEffect(() => {
    onFormChange(form, dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, dirty]);

  const set = <K extends keyof ProjectForm>(key: K, value: ProjectForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: () =>
      api.updateProject({
        id: project.id,
        expectedVersion: baseVersion,
        title: form.title.trim(),
        style: form.style.trim(),
        durationSec: form.duration.trim() ? Number(form.duration) : null,
        aspectRatio: form.aspectRatio.trim(),
        status: form.status,
        titleCard: form.titleCard,
        storyStart: form.storyStart,
        storyTurn: form.storyTurn,
        storyEnd: form.storyEnd,
        endingProps: form.endingProps,
        invariants: form.invariants,
        notes: form.notes,
      }),
    onSuccess: (r) => {
      setDirty(false);
      setBaseVersion(r.version);
      // server 會 trim 標題/風格/比例：form 立即 trim 顯示，比對值同步；
      // duration 正規化（15 與 15.0 相同）避免誤判衝突。
      const normalized = {
        ...form,
        title: form.title.trim(),
        style: form.style.trim(),
        aspectRatio: form.aspectRatio.trim(),
        titleCard: form.titleCard.trim(),
        storyStart: form.storyStart.trim(),
        storyTurn: form.storyTurn.trim(),
        storyEnd: form.storyEnd.trim(),
        endingProps: form.endingProps.trim(),
        invariants: form.invariants.trim(),
        notes: form.notes.trim(),
        duration: form.duration.trim() ? String(Number(form.duration)) : "",
      };
      setForm(normalized);
      baseServerKeyRef.current = JSON.stringify(normalized);
      setConflict(false);
      onSaved();
      showToast("專案設定已儲存。");
    },
    onError: (e) => {
      const message = e instanceof Error ? e.message : "儲存失敗，請再試一次。";
      if (message.includes("已被其他裝置")) setConflict(true);
      showToast(message, "error");
    },
  });

  const handleSave = () => {
    if (!form.title.trim()) {
      setTitleError("標題不能空白，請輸入專案標題。");
      return;
    }
    setTitleError("");
    if (form.duration.trim() && !(Number(form.duration) > 0)) {
      showToast("總時長請填大於 0 的秒數，或留空。", "error");
      return;
    }
    save.mutate();
  };

  return (
    <section
      aria-label="專案設定"
      className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <h2 className="flex items-center gap-2 font-serif text-xl font-bold">
        <Film className="h-5 w-5 text-[var(--accent)]" aria-hidden />
        專案設定
      </h2>
      {hasRealConflict({ dirty, serverVersion: project.version, baseVersion, serverKey, baseServerKey: baseServerKeyRef.current }) && (
        <div role="alert" className="mt-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
          <p>其他裝置或分頁已更新這個專案。你目前的編輯還沒存入，直接儲存會被擋下以免覆蓋對方。</p>
          <button
            type="button"
            className="mt-2 rounded-lg border border-[var(--danger)] px-3 py-1.5 font-bold"
            onClick={() => {
              setForm(projectToForm(project));
              setDirty(false);
              setBaseVersion(project.version);
              baseServerKeyRef.current = JSON.stringify(projectToForm(project));
              setConflict(false);
              onSaved();
            }}
          >
            捨棄我的變更，重新載入最新版
          </button>
        </div>
      )}
      {conflict && project.version === baseVersion && (
        <p role="alert" className="mt-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
          儲存時發生版本衝突，請重新整理頁面後再改一次。
        </p>
      )}
      <fieldset disabled={readOnly} className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <TextField
            id="p-title"
            label="標題 *"
            value={form.title}
            onChange={(v) => {
              set("title", v);
              setTitleError("");
            }}
            maxLength={100}
          />
          {titleError && (
            <p role="alert" className="mt-1 text-sm text-[var(--danger)]">
              {titleError}
            </p>
          )}
        </div>
        <TextField
          id="p-style"
          label="風格"
          value={form.style}
          onChange={(v) => set("style", v)}
          placeholder="卡通風／真實風／動畫風，可自由填寫"
          maxLength={100}
        />
        <div>
          <label htmlFor="p-duration" className={labelClass}>
            總時長（秒）
          </label>
          <input
            id="p-duration"
            type="number"
            inputMode="decimal"
            step="0.5"
            {...FIELDS.updateProject.durationSec}
            value={form.duration}
            onChange={(e) => set("duration", e.target.value)}
            placeholder="15"
            className={inputClass}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="p-aspect" className={labelClass}>
              畫面比例
            </label>
            <input
              id="p-aspect"
              value={form.aspectRatio}
              onChange={(e) => set("aspectRatio", e.target.value)}
              placeholder="16:9"
              list="aspect-suggestions-detail"
              {...FIELDS.updateProject.aspectRatio}
              className={inputClass}
            />
            <datalist id="aspect-suggestions-detail">
              <option value="16:9" />
              <option value="9:16" />
              <option value="1:1" />
              <option value="4:3" />
            </datalist>
          </div>
          <div>
            <label htmlFor="p-status" className={labelClass}>
              狀態
            </label>
            <select
              id="p-status"
              value={form.status}
              onChange={(e) => set("status", e.target.value as Status)}
              className={inputClass}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="md:col-span-2">
          <TextField
            id="p-title-card"
            label="開頭標題卡"
            value={form.titleCard}
            onChange={(v) => set("titleCard", v)}
            placeholder="標題卡約 2 秒：「標題／製作：○○」，沒有就留空"
            maxLength={500}
          />
        </div>
        <AreaField
          id="p-start"
          label="開始"
          value={form.storyStart}
          onChange={(v) => set("storyStart", v)}
          placeholder="先定開始：場景、角色位置，結尾道具開頭就先放好"
          maxLength={2000}
        />
        <AreaField
          id="p-turn"
          label="轉折"
          value={form.storyTurn}
          onChange={(v) => set("storyTurn", v)}
          placeholder="中段的轉折點"
          maxLength={2000}
        />
        <AreaField
          id="p-end"
          label="落點"
          value={form.storyEnd}
          onChange={(v) => set("storyEnd", v)}
          placeholder="最後落在哪個畫面收尾"
          maxLength={2000}
        />
        <AreaField
          id="p-props"
          label="結尾道具"
          value={form.endingProps}
          onChange={(v) => set("endingProps", v)}
          placeholder="結尾會用到的道具，開頭就要先放在場景裡或角色身上"
          maxLength={2000}
        />
        <div className="md:col-span-2">
          <AreaField
            id="p-invariants"
            label="全片不能變的"
            value={form.invariants}
            onChange={(v) => set("invariants", v)}
            placeholder="角色的臉、服裝、髮型、特徵、數量，全片一致"
            rows={3}
            maxLength={3000}
          />
        </div>
        <div className="md:col-span-2">
          <AreaField
            id="p-notes"
            label="備註"
            value={form.notes}
            onChange={(v) => set("notes", v)}
            placeholder="其他要提醒生成 AI 的事"
            rows={2}
            maxLength={3000}
          />
        </div>
      </fieldset>
      {!readOnly && (
        <SaveBar dirty={dirty} saving={save.isPending} onSave={handleSave} label="儲存專案設定" />
      )}
    </section>
  );
}

/* ---------------- 單格編輯 ---------------- */

interface ShotForm {
  shotLabel: string;
  timeRange: string;
  composition: string;
  camera: string;
  action: string;
  continuity: string;
  speed: string;
  invariants: string;
  dialogueSpeaker: string;
  dialogueText: string;
  dialogueType: Shot["dialogueType"];
  silentActors: string;
  soundSubtitle: string;
  prompt: string;
}

function shotToForm(s: Shot): ShotForm {
  return {
    shotLabel: s.shotLabel,
    timeRange: s.timeRange,
    composition: s.composition,
    camera: s.camera,
    action: s.action,
    continuity: s.continuity,
    speed: s.speed,
    invariants: s.invariants,
    dialogueSpeaker: s.dialogueSpeaker,
    dialogueText: s.dialogueText,
    dialogueType: s.dialogueType,
    silentActors: s.silentActors,
    soundSubtitle: s.soundSubtitle,
    prompt: s.prompt,
  };
}

function ShotEditor({
  project,
  shot,
  open,
  onToggle,
  onSaved,
  showToast,
  uploading,
  onUploadImage,
  onRemoveImage,
  readOnly,
  onFormChange,
}: {
  project: ProjectDetail;
  shot: Shot;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
  showToast: (text: string, tone?: "ok" | "error") => void;
  uploading: boolean;
  onUploadImage: (image: ProcessedImage) => void;
  onRemoveImage: () => void;
  readOnly: boolean;
  onFormChange: (form: ShotForm, dirty: boolean) => void;
}) {
  const [form, setForm] = useState<ShotForm>(() => shotToForm(shot));
  const [dirty, setDirty] = useState(false);
  const [baseVersion, setBaseVersion] = useState(shot.version);
  const [conflict, setConflict] = useState(false);
  const [dialogueError, setDialogueError] = useState("");
  const [clearedNote, setClearedNote] = useState(false);
  const baseServerKeyRef = useRef(JSON.stringify(shotToForm(shot)));
  const serverKey = JSON.stringify(shotToForm(shot));
  useEffect(() => {
    const action = decideVersionSync({
      dirty,
      serverKey,
      baseServerKey: baseServerKeyRef.current,
    });
    if (action === "sync-form") {
      setForm(JSON.parse(serverKey) as ShotForm);
      setBaseVersion(shot.version);
      baseServerKeyRef.current = serverKey;
    } else if (action === "sync-version") {
      setBaseVersion(shot.version);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey, dirty, shot.version]);

  useEffect(() => {
    onFormChange(form, dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, dirty]);

  const set = <K extends keyof ShotForm>(key: K, value: ShotForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: () => api.updateShot({ id: shot.id, expectedVersion: baseVersion, ...form }),
    onSuccess: (r) => {
      setDirty(false);
      setBaseVersion(r.version);
      baseServerKeyRef.current = JSON.stringify(form);
      setConflict(false);
      onSaved();
      showToast(`第 ${shot.position} 格已儲存。`);
    },
    onError: (e) => {
      const message = e instanceof Error ? e.message : "儲存失敗，請再試一次。";
      if (message.includes("已被其他裝置")) setConflict(true);
      showToast(message, "error");
    },
  });

  const handleSave = () => {
    if (form.dialogueType !== "無台詞") {
      if (!form.dialogueSpeaker.trim() || !form.dialogueText.trim()) {
        setDialogueError("有台詞時，說話者與台詞內容都要填；不想寫台詞請選「無台詞」。");
        return;
      }
    }
    setDialogueError("");
    save.mutate();
  };

  const copyShot = async () => {
    const merged: Shot = { ...shot, ...form };
    const ok = await copyText(buildShotPrompt(project, merged));
    showToast(
      ok
        ? `第 ${shot.position} 格提示詞已複製。`
        : "複製被瀏覽器擋住了，請手動選取本格提示詞複製。",
      ok ? "ok" : "error",
    );
  };

  const prefix = `shot-${shot.position}`;

  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`${open ? "收合" : "展開"}第 ${shot.position} 格編輯`}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-2)] font-serif text-lg font-black">
          {shot.position}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 font-serif font-bold [overflow-wrap:anywhere]">{form.shotLabel || `鏡${shot.position}`}</span>
            {form.timeRange && (
              <span className="text-sm tabular-nums text-[var(--dim)] [overflow-wrap:anywhere]">{form.timeRange}</span>
            )}
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                shot.filled
                  ? "bg-[var(--teal-soft)] text-[var(--teal)]"
                  : "bg-[var(--surface-2)] text-[var(--dim)]"
              }`}
            >
              {shot.filled ? "已填" : "未填"}
            </span>
            {dirty && (
              <span className="text-xs font-bold text-[var(--accent)]">未儲存</span>
            )}
          </span>
          {form.action && (
            <span className="mt-0.5 line-clamp-1 block text-sm text-[var(--dim)] [overflow-wrap:anywhere]">
              {form.action}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-[var(--dim)] transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      {open && (
        <div className="border-t border-[var(--border)] px-4 py-4">
          {hasRealConflict({ dirty, serverVersion: shot.version, baseVersion, serverKey, baseServerKey: baseServerKeyRef.current }) && (
            <div role="alert" className="mb-4 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
              <p>其他裝置或分頁已更新這一格。你目前的編輯還沒存入，直接儲存會被擋下以免覆蓋對方。</p>
              <button
                type="button"
                className="mt-2 rounded-lg border border-[var(--danger)] px-3 py-1.5 font-bold"
                onClick={() => {
                  setForm(shotToForm(shot));
                  setDirty(false);
                  setBaseVersion(shot.version);
                  baseServerKeyRef.current = JSON.stringify(shotToForm(shot));
                  setConflict(false);
                  onSaved();
                }}
              >
                捨棄我的變更，重新載入最新版
              </button>
            </div>
          )}
          {conflict && shot.version === baseVersion && (
            <p role="alert" className="mb-4 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
              儲存時發生版本衝突，請重新整理頁面後再改一次。
            </p>
          )}
          <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-2">
            <TextField
              id={`${prefix}-label`}
              label="鏡號"
              value={form.shotLabel}
              onChange={(v) => set("shotLabel", v)}
              placeholder={`鏡${shot.position}`}
              maxLength={50}
            />
            <TextField
              id={`${prefix}-time`}
              label="時間段"
              value={form.timeRange}
              onChange={(v) => set("timeRange", v)}
              placeholder="0:02–0:03.5"
              maxLength={50}
            />
            <AreaField
              id={`${prefix}-composition`}
              label="構圖／景別"
              value={form.composition}
              onChange={(v) => set("composition", v)}
              placeholder="全景／中景／近景＋角色位置"
              rows={2}
              maxLength={1000}
            />
            <AreaField
              id={`${prefix}-camera`}
              label="運鏡"
              value={form.camera}
              onChange={(v) => set("camera", v)}
              placeholder="固定／推近／拉遠／跟拍"
              rows={2}
              maxLength={500}
            />
            <div className="md:col-span-2">
              <AreaField
                id={`${prefix}-action`}
                label="動作"
                value={form.action}
                onChange={(v) => set("action", v)}
                placeholder="每格只寫一個變化"
                rows={2}
                maxLength={2000}
              />
            </div>
            <div className="md:col-span-2">
              <AreaField
                id={`${prefix}-continuity`}
                label="接續上一格"
                value={form.continuity}
                onChange={(v) => set("continuity", v)}
                placeholder={
                  shot.position === 1
                    ? "第 1 格寫開場姿勢：重心、手和視線"
                    : "上一格的結束姿勢、重心、手和視線，寫成這一格的開始條件"
                }
                rows={2}
                maxLength={2000}
              />
            </div>
            <AreaField
              id={`${prefix}-speed`}
              label="速度"
              value={form.speed}
              onChange={(v) => set("speed", v)}
              placeholder="前進約一棟樓寬／1.5 秒"
              hint="寫距離＋時間，不要只寫快慢；加速前先停頓，停頓秒數也寫明。"
              rows={2}
              maxLength={1000}
            />
            <AreaField
              id={`${prefix}-invariants`}
              label="本格不能變的"
              value={form.invariants}
              onChange={(v) => set("invariants", v)}
              placeholder="這一格要守住的臉、服裝、髮型、角色特徵"
              rows={2}
              maxLength={2000}
            />
          </fieldset>

          <fieldset disabled={readOnly} className="mt-5 rounded-lg border border-[var(--border)] p-3">
            <legend className="px-1 text-sm font-bold">台詞</legend>
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor={`${prefix}-dialogue-type`} className={labelClass}>
                  畫內／畫外／無台詞
                </label>
                <select
                  id={`${prefix}-dialogue-type`}
                  value={form.dialogueType}
                  onChange={(e) => {
                    const next = e.target.value as Shot["dialogueType"];
                    if (next === "無台詞" && (form.dialogueSpeaker.trim() || form.dialogueText.trim())) {
                      setForm((f) => ({ ...f, dialogueType: next, dialogueSpeaker: "", dialogueText: "" }));
                      setDirty(true);
                      setClearedNote(true);
                    } else {
                      set("dialogueType", next);
                      setClearedNote(false);
                    }
                    setDialogueError("");
                  }}
                  className={inputClass}
                >
                  <option value="畫內">畫內</option>
                  <option value="畫外">畫外</option>
                  <option value="無台詞">無台詞</option>
                </select>
              </div>
              <TextField
                id={`${prefix}-speaker`}
                label="說話者"
                value={form.dialogueSpeaker}
                onChange={(v) => set("dialogueSpeaker", v)}
                placeholder={form.dialogueType === "無台詞" ? "無台詞時不用填" : "誰說話"}
                maxLength={100}
                disabled={form.dialogueType === "無台詞"}
              />
              <TextField
                id={`${prefix}-dialogue-text`}
                label="台詞內容"
                value={form.dialogueText}
                onChange={(v) => set("dialogueText", v)}
                placeholder={form.dialogueType === "無台詞" ? "無台詞時不用填" : "說什麼"}
                maxLength={1000}
                disabled={form.dialogueType === "無台詞"}
              />
            </div>
            <p className="mt-2 text-xs text-[var(--dim)] [overflow-wrap:anywhere]">
              目前台詞表顯示：{dialogueSummary({ ...shot, ...form })}
            </p>
            {clearedNote && (
              <p className="mt-1 text-xs text-[var(--accent)]">
                已清空說話者與台詞內容（選「無台詞」時不保留舊台詞）。
              </p>
            )}
            {dialogueError && (
              <p role="alert" className="mt-1 text-sm text-[var(--danger)]">
                {dialogueError}
              </p>
            )}
            <div className="mt-3">
              <AreaField
                id={`${prefix}-silent`}
                label="不說話者"
                value={form.silentActors}
                onChange={(v) => set("silentActors", v)}
                placeholder="寫明誰不說話、嘴巴閉好"
                rows={2}
                maxLength={1000}
              />
            </div>
          </fieldset>

          <fieldset disabled={readOnly} className="mt-4 grid gap-4">
            <AreaField
              id={`${prefix}-sound`}
              label="音效／字幕"
              value={form.soundSubtitle}
              onChange={(v) => set("soundSubtitle", v)}
              placeholder="環境音、哨聲、泡泡聲；字幕內容或無字幕"
              rows={2}
              maxLength={1000}
            />
            <AreaField
              id={`${prefix}-prompt`}
              label="本格提示詞"
              value={form.prompt}
              onChange={(v) => set("prompt", v)}
              placeholder="這一格的生成提示詞"
              rows={3}
              maxLength={4000}
            />
          </fieldset>

          <div className="mt-4">
            <ImageSlot
              title={`第 ${shot.position} 格畫面圖`}
              badge="本格預覽"
              badgeTone="neutral"
              imageUrl={shot.imageUrl}
              uploading={uploading}
              onUpload={onUploadImage}
              onRemove={onRemoveImage}
              compact
              readOnly={readOnly}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!readOnly && (
              <SaveBar
                dirty={dirty}
                saving={save.isPending}
                onSave={handleSave}
                label={`儲存第 ${shot.position} 格`}
              />
            )}
            <button
              type="button"
              onClick={() => void copyShot()}
              aria-label={`複製第 ${shot.position} 格提示詞`}
              className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-medium"
            >
              <Copy className="h-5 w-5" aria-hidden />
              複製本格提示詞
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
