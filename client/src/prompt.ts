// 整份生成提示詞組裝：格式照使用者規格（標題→基本資料→三點→規則→九格→台詞表→備註→結尾提醒）。
import type { ApiResponse } from "./api";
import type { api } from "./api";

export type ProjectDetail = ApiResponse<typeof api, "getProject">["project"];
export type Shot = ApiResponse<typeof api, "getProject">["shots"][number];

export const FIXED_RULES = [
  "先做 3×3 九宮格分鏡確認構圖、表情、動作，再生成影片。",
  "九宮格圖只給確認用；生成時用乾淨單張關鍵畫面，避免格線、文字混入。",
  "先定開始、轉折、落點，其餘格子做銜接；結尾道具開頭先放好。",
  "每格只寫一個變化；不能變的（臉、服裝、髮型、角色特徵）全片一致。",
  "速度寫距離＋時間，不要只寫快慢；加速前先停頓。",
  "台詞另列表：格號、說話者、畫內／畫外；不說話的人寫明閉嘴。",
  "上一格的結束姿勢、重心、手和視線，就是下一格的開始條件。",
  "發現錯誤先回報，未經確認不要自行修改或重跑。",
];

function line(label: string, value: string): string | null {
  const v = value.trim();
  return v ? `${label}：${v}` : null;
}

export function dialogueSummary(shot: Shot): string {
  if (shot.dialogueType === "無台詞") return "無台詞";
  const speaker = shot.dialogueSpeaker.trim() || "（未填說話者）";
  const text = shot.dialogueText.trim() || "（未填台詞）";
  return `${speaker}（${shot.dialogueType}）：「${text}」`;
}

/** 單格複製：優先用本格提示詞欄位，空白時用該格欄位組裝。 */
export function buildShotPrompt(project: ProjectDetail, shot: Shot): string {
  if (shot.prompt.trim()) return shot.prompt.trim();
  const parts = [
    `【${shot.shotLabel || `鏡${shot.position}`}】${project.title}`,
    line("時間段", shot.timeRange),
    line("構圖／景別", shot.composition),
    line("運鏡", shot.camera),
    line("動作", shot.action),
    line("接續上一格", shot.continuity),
    line("速度", shot.speed),
    line("本格不能變的", shot.invariants),
    `台詞：${dialogueSummary(shot)}`,
    line("不說話者", shot.silentActors),
    line("音效／字幕", shot.soundSubtitle),
  ].filter((p): p is string => p != null);
  return parts.join("\n");
}

export function buildFullPrompt(project: ProjectDetail, shots: Shot[]): string {
  const out: string[] = [];
  out.push(`【影片生成提示詞】${project.title}`);
  out.push("");
  const basics = [
    line("風格", project.style),
    project.durationSec != null ? `總時長：${project.durationSec} 秒` : null,
    line("畫面比例", project.aspectRatio),
    line("開頭標題卡", project.titleCard),
  ].filter((p): p is string => p != null);
  out.push(...(basics.length ? basics : ["（未填）"]));
  out.push("");
  out.push("【開始／轉折／落點】");
  const beats = [
    line("開始", project.storyStart),
    line("轉折", project.storyTurn),
    line("落點", project.storyEnd),
    project.endingProps.trim()
      ? `結尾道具（開頭先放好）：${project.endingProps.trim()}`
      : null,
  ].filter((p): p is string => p != null);
  out.push(...(beats.length ? beats : ["（未填）"]));
  out.push("");
  out.push("【全片不能變的】");
  out.push(project.invariants.trim() || "（未填）");
  out.push("");
  out.push("【固定規則】");
  FIXED_RULES.forEach((rule, i) => out.push(`${i + 1}. ${rule}`));
  out.push("");
  out.push("【3×3 九宮格分鏡】");
  for (const shot of shots) {
    out.push("");
    const heading = [shot.shotLabel || `鏡${shot.position}`, shot.timeRange.trim()]
      .filter(Boolean)
      .join("｜");
    out.push(`第 ${shot.position} 格（${heading}）`);
    const fields = [
      line("構圖／景別", shot.composition),
      line("運鏡", shot.camera),
      line("動作", shot.action),
      line("接續上一格", shot.continuity),
      line("速度", shot.speed),
      line("本格不能變的", shot.invariants),
      `台詞：${dialogueSummary(shot)}`,
      line("不說話者", shot.silentActors),
      line("音效／字幕", shot.soundSubtitle),
      line("本格提示詞", shot.prompt),
    ].filter((p): p is string => p != null);
    out.push(...(fields.length ? fields : ["（未填）"]));
  }
  out.push("");
  out.push("【台詞表】");
  for (const shot of shots) {
    const silent = shot.silentActors.trim();
    if (shot.dialogueType === "無台詞") {
      out.push(
        `格${shot.position}｜無台詞${silent ? `｜不說話者：${silent}` : ""}`,
      );
    } else {
      const speaker = shot.dialogueSpeaker.trim() || "（未填說話者）";
      const text = shot.dialogueText.trim() || "（未填台詞）";
      out.push(
        `格${shot.position}｜${speaker}｜${shot.dialogueType}｜「${text}」${silent ? `｜不說話者：${silent}` : ""}`,
      );
    }
  }
  if (project.notes.trim()) {
    out.push("");
    out.push("【備註】");
    out.push(project.notes.trim());
  }
  out.push("");
  out.push("發現錯誤先回報給我，未經我確認不要自行修改或重跑。");
  return out.join("\n");
}
