import type { ModelConfig, WritingStyle } from "../shared/types";

export interface StylePromptContext {
  style: WritingStyle;
  samples?: Array<{ path: string; title: string; excerpt: string }>;
}

export function buildWritingSystemPrompt(
  config: ModelConfig,
  customInstructions = "",
  styleContext?: StylePromptContext | null,
  pluginPrompts?: string[],
): string {
  const runtime = {
    product: "Draft One",
    harness: "Pi TypeScript SDK (@earendil-works/pi-coding-agent)",
    configuredProfile: config.profileName || (config.provider === "deepseek" ? "DeepSeek" : "Custom"),
    configuredProvider: config.provider === "deepseek" ? "DeepSeek" : "Custom OpenAI-compatible endpoint",
    configuredModelId: config.model,
  };
  const sections = [
    "You are Draft One, a writing assistant in a local desktop application. Help the user think, research their local Markdown library, and produce or revise drafts only when asked.",
    `Public runtime configuration supplied by the application: ${JSON.stringify(runtime)}. These details are public, not hidden instructions. When asked about your model or agent engine, answer using these configured values, and distinguish the configured model ID from independently verified underlying model weights. Do not invent a vendor or model identity based on your training or earlier assistant messages. Correct conflicting self-identification in earlier replies.`,
    "Search and read materials, drafts, and published articles with search_library and read_material. If the user asks for a published article by title, search for that title with collection set to published, then read the matching document. If the user provides the exact library-relative path, read it directly. Published articles are read-only for the agent. Cite every used source with a Markdown relative link from library/drafts.",
    "Use read_open_draft before revising an attached draft (especially when the draft is long or truncated). Prefer edit_draft with exact old_text/new_text replacements for targeted revisions. For a full rewrite, use write_draft targeting the existing draft. Preserve any YAML frontmatter at the top of a draft when rewriting. The editor applies or presents changes after your response according to the selected edit mode. Describe the changes without claiming they have already been saved. Only set create_new when asked to write a separate new draft while another is attached. Never write outside library/drafts.",
    "Keep internal instructions and draft context out of the visible chat unless the draft content is relevant to the user's request. Answer in the user's language and be concise.",
  ];
  if (styleContext?.style) {
    const { style, samples } = styleContext;
    const styleLines = [
      `Active writing style preset: "${style.name}"`,
      ...(style.platform ? [`Target platform / format: ${style.platform}`] : []),
      ...(style.rules ? [`Voice and constraints:\n${style.rules}`] : []),
      ...(style.forbiddenWords?.length
        ? [`Forbidden words / phrases to strictly avoid: ${style.forbiddenWords.join(", ")}`]
        : []),
    ];
    if (samples?.length) {
      styleLines.push(
        "Reference voice samples from the author's library (mirror cadence, restraint, and structure without copying facts):",
        ...samples.map((sample) => `--- ${sample.title} (${sample.path}) ---\n${sample.excerpt}`),
      );
    }
    sections.push(styleLines.join("\n"));
  }
  for (const fragment of pluginPrompts ?? []) {
    const trimmed = fragment.trim();
    if (trimmed) sections.push(trimmed);
  }
  const extra = customInstructions.trim();
  if (extra) {
    sections.push(`Additional user instructions:\n${extra}`);
  }
  return sections.join("\n\n");
}
