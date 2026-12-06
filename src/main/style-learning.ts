import { app } from "electron";
import path from "node:path";
import type { Model, TextContent } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { stripFrontmatter } from "../shared/frontmatter";
import type { LoadedPluginSummary } from "../shared/plugin-types";
import type { ModelConfig, StyleFeedbackInput, WorkspaceInfo, WritingStyle } from "../shared/types";
import { builtinModel, isLocalEndpoint } from "./model-catalog";
import type { PluginHost } from "./plugin-host";
import * as settingsStore from "./settings";
import { isExternalDocumentPath, readMarkdown } from "./workspace";

function extractReplyText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((item): item is TextContent => Boolean(item && typeof item === "object" && "type" in item && item.type === "text"))
    .map((item) => item.text)
    .join("");
}

function parseJsonObject<T>(raw: string): Partial<T> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const blockMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!blockMatch) return null;
  try {
    const parsed = JSON.parse(blockMatch[0]);
    return parsed && typeof parsed === "object" ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

export async function completeWithActiveModel(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 1024,
): Promise<string> {
  const config: ModelConfig = await settingsStore.getModelConfig();
  if (!config.apiKey && !isLocalEndpoint(new URL(config.baseUrl))) {
    throw new Error("Add an API key in model settings before running style learning.");
  }

  const runtime = await ModelRuntime.create({
    authPath: path.join(app.getPath("userData"), "pi-auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const providerId = `draft-one-helper-${config.profileId || config.provider}`;
  const builtin = builtinModel(runtime, config.baseUrl, config.model);
  runtime.registerProvider(providerId, {
    name: config.profileName || (config.provider === "deepseek" ? "DeepSeek" : "Custom OpenAI-compatible"),
    baseUrl: config.baseUrl.replace(/\/+$/, "").replace(/\/chat\/completions$/, ""),
    api: "openai-completions",
    apiKey: config.apiKey || "ollama",
    models: [
      {
        id: config.model,
        name: config.model,
        input: builtin?.input || ["text"],
        cost: builtin?.cost || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        reasoning: Boolean(config.supportsReasoning),
        thinkingLevelMap: config.thinkingLevelMap,
        contextWindow: builtin?.contextWindow || 64000,
        maxTokens: builtin?.maxTokens || 8192,
        ...(builtin?.api === "openai-completions" && builtin.compat ? { compat: builtin.compat } : {}),
      },
    ],
  });

  const model = runtime.getModel(providerId, config.model) as Model<any> | undefined;
  if (!model) throw new Error("Could not initialize the configured model.");

  const reply = await runtime.completeSimple(
    model,
    {
      systemPrompt,
      messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }],
    },
    { maxTokens, signal: AbortSignal.timeout(25000) },
  );
  return extractReplyText(reply.content).trim();
}

export async function extractStyleFromSamples(
  workspace: WorkspaceInfo,
  pluginHost: PluginHost,
  samplePaths: string[],
  nameHint?: string,
): Promise<WritingStyle> {
  const uniquePaths = [...new Set(samplePaths.map((p) => p.trim()).filter(Boolean))].slice(0, 5);
  if (!uniquePaths.length) {
    throw new Error("Select at least one article to extract a writing style.");
  }

  const samples: Array<{ path: string; body: string }> = [];
  for (const relPath of uniquePaths) {
    try {
      const raw = isExternalDocumentPath(relPath)
        ? await pluginHost.readExternalDocument(workspace, relPath)
        : await readMarkdown(workspace, relPath);
      const body = stripFrontmatter(raw).trim().slice(0, 2000);
      if (body) samples.push({ path: relPath, body });
    } catch {
      // Skip unreadable samples
    }
  }
  if (!samples.length) {
    throw new Error("Could not read any of the selected sample articles.");
  }

  const systemPrompt = [
    "You are an editorial voice analyst. Analyze the author's sample articles to distill a crisp, reusable personal writing style card.",
    "Focus on sentence rhythm, opening structure, paragraph density, tone restraint, transition habits, and phrases the author avoids.",
    "Output strictly valid JSON with keys: name (short string), platform (short string), rules (concise actionable instructions under 250 words), forbiddenWords (array of 5-12 cliché or AI-sounding words/phrases to avoid).",
  ].join("\n");

  const userPrompt = [
    ...(nameHint?.trim() ? [`Preferred style name hint: ${nameHint.trim()}`] : []),
    ...samples.map((s, idx) => `=== Sample ${idx + 1}: ${s.path} ===\n${s.body}`),
  ].join("\n\n");

  const rawReply = await completeWithActiveModel(systemPrompt, userPrompt, 1024);
  const parsed = parseJsonObject<{
    name: string;
    platform: string;
    rules: string;
    forbiddenWords: string[];
  }>(rawReply);

  const forbiddenWords = Array.isArray(parsed?.forbiddenWords)
    ? [...new Set(parsed.forbiddenWords.map((w) => String(w).trim()).filter(Boolean))].slice(0, 20)
    : [];

  return {
    id: `style-${Date.now().toString(36)}`,
    name: nameHint?.trim() || (typeof parsed?.name === "string" && parsed.name.trim()) || "Extracted Style",
    platform: typeof parsed?.platform === "string" ? parsed.platform.trim() : "",
    rules: (typeof parsed?.rules === "string" && parsed.rules.trim()) || rawReply,
    ...(forbiddenWords.length ? { forbiddenWords } : {}),
    referencePaths: samples.map((s) => s.path).slice(0, 3),
  };
}

export async function learnStyleRuleFromFeedback(
  workspace: WorkspaceInfo,
  pluginHost: PluginHost,
  styleId: string,
  feedback: StyleFeedbackInput,
): Promise<{ rule: string; forbiddenWords: string[]; plugins: LoadedPluginSummary[] }> {
  const summaries = await pluginHost.ensureLoaded(workspace);
  const stylePlugin = summaries.find((item) => item.id === "style-engine" || item.styles.length > 0);
  const currentStyles: WritingStyle[] = (stylePlugin?.styles ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    platform: item.platform,
    rules: item.rules,
    forbiddenWords: [...(item.forbiddenWords ?? [])],
    referencePaths: [...item.referencePaths],
  }));

  const target = currentStyles.find((item) => item.id === styleId);
  if (!target) {
    throw new Error("Active style not found.");
  }

  const systemPrompt = [
    "You refine a writer's personal style guide from a rejected or manually overridden AI suggestion.",
    "Distill ONE short, concrete writing rule (1 sentence in the language of the text) describing what habit or phrasing to avoid, plus optional specific cliché words/phrases to ban.",
    'Output strictly valid JSON: { "rule": string, "forbiddenWords": string[] }.',
  ].join("\n");

  const userPrompt = [
    `Style: ${target.name}`,
    `Feedback type: ${feedback.kind}`,
    ...(feedback.originalText ? [`Original passage:\n${feedback.originalText.slice(0, 600)}`] : []),
    `AI suggestion that the author disliked:\n${feedback.aiText.slice(0, 600)}`,
    ...(feedback.userText ? [`Author's manual revision:\n${feedback.userText.slice(0, 600)}`] : []),
  ].join("\n\n");

  const rawReply = await completeWithActiveModel(systemPrompt, userPrompt, 512);
  const parsed = parseJsonObject<{ rule: string; forbiddenWords: string[] }>(rawReply);
  const cleanRule =
    (typeof parsed?.rule === "string" && parsed.rule.trim()) ||
    rawReply.split(/\r?\n/, 1)[0].replace(/^[-*\s]+/, "").trim();

  const newForbidden = Array.isArray(parsed?.forbiddenWords)
    ? parsed.forbiddenWords.map((w) => String(w).trim()).filter(Boolean)
    : [];

  if (cleanRule && !target.rules.includes(cleanRule)) {
    const bullet = `- ${cleanRule}`;
    target.rules = target.rules.trim() ? `${target.rules.trim()}\n${bullet}` : bullet;
  }

  const mergedForbidden = [...new Set([...(target.forbiddenWords ?? []), ...newForbidden])].slice(0, 30);
  target.forbiddenWords = mergedForbidden;

  const plugins = await pluginHost.saveWorkspaceStyles(workspace, currentStyles, styleId);
  return { rule: cleanRule, forbiddenWords: mergedForbidden, plugins };
}
