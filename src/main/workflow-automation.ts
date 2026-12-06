import { withFrontmatter } from "../shared/frontmatter";
import type { MarkdownFile, TopicBriefCard, WorkspaceInfo } from "../shared/types";
import type { PluginHost } from "./plugin-host";
import { completeWithActiveModel } from "./style-learning";
import { createDraft, isExternalDocumentPath, listMarkdown, readMarkdown, saveMarkdown } from "./workspace";

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function extractJsonArray(raw: string): unknown[] {
  const cleaned = stripJsonFence(raw);
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Model did not return a JSON array of topic briefs.");
  }
  const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed)) {
    throw new Error("Topic brief payload must be a JSON array.");
  }
  return parsed;
}

function normalizeStringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .slice(0, limit);
}

export async function generateTopicBrief(
  workspace: WorkspaceInfo,
  pluginHost: PluginHost,
  days = 14,
): Promise<TopicBriefCard[]> {
  const [localFiles, externalDocs] = await Promise.all([
    listMarkdown(workspace),
    pluginHost.listExternalDocuments(workspace),
  ]);
  const nonDrafts = [...localFiles.filter((file) => file.collection !== "drafts"), ...externalDocs]
    .sort((a, b) => b.modifiedAt - a.modifiedAt);

  if (nonDrafts.length === 0) return [];

  const cutoff = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000;
  const recent = nonDrafts.filter((file) => file.modifiedAt >= cutoff);
  const selected = (recent.length > 0 ? recent : nonDrafts.slice(0, 10)).slice(0, 8);

  const loadedDocs: Array<{ file: MarkdownFile; content: string }> = [];
  for (const file of selected) {
    try {
      const content = isExternalDocumentPath(file.path)
        ? await pluginHost.readExternalDocument(workspace, file.path)
        : await readMarkdown(workspace, file.path);
      if (content.trim()) {
        loadedDocs.push({ file, content: content.trim().slice(0, 1400) });
      }
    } catch {
      // Skip unreadable candidate files while keeping the remaining notes.
    }
  }

  if (loadedDocs.length === 0) return [];

  const validPaths = new Set(loadedDocs.map((item) => item.file.path));
  const systemPrompt = [
    "You are an editorial topic synthesis assistant inside Draft One.",
    "Read the user's recent notes and external sources, then return ONLY a valid JSON array (no prose, no markdown wrapper) of 3 to 5 distinct TopicBriefCard objects.",
    "Each object must have exact keys: title (string), angle (string), outline (string[] of 3-5 points), sourcePaths (string[]).",
    "Strict rules:",
    "1. Every path in sourcePaths MUST exactly match one of the provided [path] identifiers.",
    "2. Ground every title, angle, and outline point in facts present in the provided notes.",
    "3. Keep titles crisp and avoid generic clickbait.",
  ].join("\n");

  const userPrompt = [
    `Synthesize 3-5 topic brief cards from these ${loadedDocs.length} recent notes (window: ${days} days):`,
    "",
    ...loadedDocs.map(
      ({ file, content }, index) =>
        `### Note ${index + 1}\npath: ${file.path}\ntitle: ${file.title}\ncontent:\n${content}\n`,
    ),
  ].join("\n");

  const rawReply = await completeWithActiveModel(systemPrompt, userPrompt, 1600);
  const parsedItems = extractJsonArray(rawReply);

  const cards: TopicBriefCard[] = [];
  for (const item of parsedItems) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const angle = typeof record.angle === "string" ? record.angle.trim() : "";
    if (!title) continue;
    const outline = normalizeStringList(record.outline, 6);
    const sourcePaths = [...new Set(normalizeStringList(record.sourcePaths, 8).filter((p) => validPaths.has(p)))];
    cards.push({ title, angle, outline, sourcePaths });
    if (cards.length >= 5) break;
  }

  return cards;
}

export async function createIdeaDraftFromTopic(
  workspace: WorkspaceInfo,
  card: TopicBriefCard,
): Promise<{ file: MarkdownFile; pinnedPaths: string[] }> {
  const cleanTitle = card.title.trim() || "Untitled Idea";
  const created = await createDraft(workspace, cleanTitle);
  const validSources = [...new Set((card.sourcePaths || []).map((item) => item.trim()).filter(Boolean))];
  const sections: string[] = [`# ${cleanTitle}`];
  if (card.angle?.trim()) {
    sections.push("", `> ${card.angle.trim()}`);
  }
  if (card.outline && card.outline.length > 0) {
    sections.push("", "## Outline", "", ...card.outline.map((point) => `- ${point.trim()}`).filter((line) => line !== "-"));
  }
  if (validSources.length > 0) {
    sections.push("", "## Sources", "", ...validSources.map((sourcePath) => `- [${sourcePath}](${sourcePath})`));
  }
  const markdown = withFrontmatter(`${sections.join("\n")}\n`, { stage: "idea" });
  const saved = await saveMarkdown(workspace, created.path, markdown, undefined, "drafts", "manual");
  return { file: saved, pinnedPaths: validSources };
}

export async function deriveChannelContent(promptTemplate: string, draftMarkdown: string): Promise<string> {
  const trimmedPrompt = promptTemplate.trim();
  const trimmedDraft = draftMarkdown.trim();
  if (!trimmedDraft) {
    throw new Error("Current draft is empty.");
  }
  const systemPrompt = [
    "You are an editorial channel adaptation assistant inside Draft One.",
    "Follow the channel format instructions to produce derivative copy in the user's language and tone.",
    "Never modify or claim to overwrite the original draft, and output only the adapted channel content.",
  ].join(" ");
  const userPrompt = [
    `Channel prompt:\n${trimmedPrompt}`,
    "",
    `Source draft (read-only):\n${trimmedDraft.slice(0, 14000)}`,
  ].join("\n");
  return (await completeWithActiveModel(systemPrompt, userPrompt, 1600)).trim();
}
