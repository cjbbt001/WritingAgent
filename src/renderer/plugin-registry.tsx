import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  LoadedPluginSummary,
  PluginExporterContribution,
  PluginSelectionAction,
  PluginSlashCommand,
  PluginStyleCard,
  PluginViewContribution,
} from "../shared/plugin-types";

export const DEFAULT_BUILTIN_SUMMARIES: LoadedPluginSummary[] = [
  {
    id: "studio-kanban",
    name: "Studio Kanban",
    version: "1.0.0",
    description: "Four-stage content pipeline board and fleeting quick capture bar.",
    source: "builtin",
    rootPath: "",
    enabled: true,
    permissions: ["read:library", "register:view"],
    slotBadges: ["view"],
    config: {},
    views: [{ id: "studio", label: "Studio", slot: "workspace-mode", componentKey: "studio-kanban" }],
    slashCommands: [],
    selectionActions: [],
    styles: [],
    exporters: [],
  },
  {
    id: "style-engine",
    name: "Personal Style Engine",
    version: "1.0.0",
    description: "Declarative Markdown style cards, voice rules, and reference sample injection.",
    source: "builtin",
    rootPath: "",
    enabled: true,
    permissions: ["read:library", "register:style"],
    slotBadges: ["style"],
    config: {},
    views: [],
    slashCommands: [],
    selectionActions: [],
    styles: [
      {
        id: "deep-opinion",
        name: "深度观点",
        platform: "微信公众号 · 深度专栏",
        rules: "冷静克制，先给核心判断再展开论证。避免感叹号、廉价情绪词和空泛的“赋能/颠覆”表达。每段简短清晰，留出阅读呼吸感。",
        forbiddenWords: ["赋能", "抓手", "闭环", "颠覆", "总而言之", "不仅如此", "综上所述"],
        referencePaths: [],
        pluginId: "style-engine",
      },
      {
        id: "quiet-essay",
        name: "随笔散文",
        platform: "专栏 · 个人随笔",
        rules: "温和诚实，从具体细节或日常观察切入，不急于下结论。句式有长短节奏，避免说教感。",
        forbiddenWords: ["综上所述", "不难发现", "显而易见", "让我们一起", "升华"],
        referencePaths: [],
        pluginId: "style-engine",
      },
      {
        id: "short-note",
        name: "短文笔记",
        platform: "小红书 · 即刻短帖",
        rules: "第一句直奔问题或反常识结论，信息密度高，用简洁分点呈现要点，去掉冗余铺垫。",
        forbiddenWords: ["众所周知", "无独有偶", "赋能", "总而言之"],
        referencePaths: [],
        pluginId: "style-engine",
      },
    ],
    exporters: [],
  },
  {
    id: "channel-distributors",
    name: "Channel Distributors & Export",
    version: "1.0.0",
    description: "Styled HTML/WeChat rich-text themes and multi-platform adaptation prompts.",
    source: "builtin",
    rootPath: "",
    enabled: true,
    permissions: ["read:library", "register:exporter"],
    slotBadges: ["exporter"],
    config: {},
    views: [],
    slashCommands: [],
    selectionActions: [],
    styles: [],
    exporters: [
      { id: "paper", name: "Paper Ink", kind: "html-theme", themeId: "paper", pluginId: "channel-distributors" },
      { id: "charcoal", name: "Editorial Charcoal", kind: "html-theme", themeId: "charcoal", pluginId: "channel-distributors" },
      { id: "sage", name: "Quiet Sage", kind: "html-theme", themeId: "sage", pluginId: "channel-distributors" },
      {
        id: "wechat",
        name: "WeChat titles & summary",
        kind: "agent-prompt",
        promptTemplate: "请基于当前草稿，给出 5 个克制、有信息增量的微信公众号候选标题，以及一段 60 字以内的推荐语/摘要。不要修改原草稿。",
        pluginId: "channel-distributors",
      },
      {
        id: "xiaohongshu",
        name: "Xiaohongshu cards",
        kind: "card-splitter",
        promptTemplate: "请基于当前草稿，改写为一篇适合小红书发布的图文笔记：包含 3 个候选标题、高信息密度的分段正文（每段 2-3 行）以及 5 个精准话题标签。不要修改原草稿。",
        pluginId: "channel-distributors",
      },
      {
        id: "douyin-prose",
        name: "Douyin prose pacing",
        kind: "prose-pacing",
        promptTemplate: "请把当前草稿改写为适合抖音/短视频口播的长篇散文体/节奏感脚本：第一句直接抛钩子，把长句拆成短气口句，每 1–2 句空一行。不要修改原草稿。",
        pluginId: "channel-distributors",
      },
      {
        id: "thread",
        name: "Short thread",
        kind: "agent-prompt",
        promptTemplate: "请基于当前草稿，提炼为一组 4-6 条连贯的即刻/X 短帖串，每条控制在 140 字以内，首条直奔核心判断。不要修改原草稿。",
        pluginId: "channel-distributors",
      },
    ],
  },
  {
    id: "external-sources",
    name: "External Knowledge Sources",
    version: "1.0.0",
    description: "Mount local Obsidian vaults or Zotero Markdown folders as read-only reference libraries.",
    source: "builtin",
    rootPath: "",
    enabled: true,
    permissions: ["read:external-path", "read:library"],
    slotBadges: ["source"],
    config: { sources: [] },
    configSchema: {
      sources: {
        type: "string[]",
        label: "External folders (Alias=Path or Path per line)",
        default: [],
      },
    },
    views: [],
    slashCommands: [],
    selectionActions: [],
    styles: [],
    exporters: [],
  },
  {
    id: "workflow-automation",
    name: "Workflow Automation & Selection Actions",
    version: "1.0.0",
    description: "Quick selection rewrite actions and semi-automated research-to-outline workflows.",
    source: "builtin",
    rootPath: "",
    enabled: true,
    permissions: ["read:library", "propose:draft-edit", "register:selection-action", "register:command"],
    slotBadges: ["selection", "command"],
    config: {},
    views: [],
    slashCommands: [
      {
        command: "/brief",
        title: "Topic brief",
        description: "Synthesize recent notes into 3–5 topic briefs",
        promptTemplate:
          "Inspect the user's recent library notes and pinned/external sources (read-only). Synthesize 3 to 5 specific, angle-driven topic briefs grounded only in observed files.",
        pluginId: "workflow-automation",
      },
      {
        command: "/outline",
        title: "Draft outline",
        description: "Build a structured outline from draft and pinned sources",
        promptTemplate:
          "Based on the current draft (if any) and pinned/library sources, propose a crisp, logical section-by-section outline tailored to the user's active writing style using edit_draft or write_draft.",
        pluginId: "workflow-automation",
      },
    ],
    selectionActions: [
      {
        id: "polish-style",
        label: "Polish in style",
        promptTemplate: "请结合当前激活的写作风格（若未指定则保持克制自然的个人表达），仅对当前选中的段落进行润色改写，调用 edit_draft 提交原位修改建议，不要改动其他段落。",
        pluginId: "workflow-automation",
      },
      {
        id: "tighten-prose",
        label: "Tighten prose",
        promptTemplate: "请将当前选中的段落精简压缩，删掉冗余修饰词、套话与重复铺垫，保留核心判断与语气节奏，调用 edit_draft 提交原位修改建议，不要改动其他段落。",
        pluginId: "workflow-automation",
      },
      {
        id: "cite-library",
        label: "Support with sources",
        promptTemplate: "请先用 search_library 和 read_material 在资料库（含外部挂载素材）中检索与当前选中段落相关的笔记、摘录或旧文，用真实具体的论据充实该段并附上 Markdown 来源链接，调用 edit_draft 提交原位修改建议。",
        pluginId: "workflow-automation",
      },
    ],
    styles: [],
    exporters: [],
  },
];

export interface PluginSlotsState {
  plugins: LoadedPluginSummary[];
  hasHostApi: boolean;
  setPlugins: (next: LoadedPluginSummary[]) => void;
  refreshPlugins: () => Promise<void>;
  workspaceViews: PluginViewContribution[];
  studioEnabled: boolean;
  stylePluginEnabled: boolean;
  styles: PluginStyleCard[];
  exporters: PluginExporterContribution[];
  slashCommands: PluginSlashCommand[];
  selectionActions: PluginSelectionAction[];
}

export function usePlugins(workspacePath?: string): PluginSlotsState {
  const hasHostApi = Boolean(typeof window !== "undefined" && window.draftOne?.listPlugins);
  const [plugins, setPlugins] = useState<LoadedPluginSummary[]>(DEFAULT_BUILTIN_SUMMARIES);

  const refreshPlugins = useCallback(async () => {
    if (!window.draftOne?.listPlugins) return;
    try {
      const next = await window.draftOne.listPlugins();
      if (Array.isArray(next)) setPlugins(next);
    } catch {
      // Keep current snapshot on transient read failure
    }
  }, []);

  useEffect(() => {
    void refreshPlugins();
  }, [refreshPlugins, workspacePath]);

  useEffect(() => {
    if (!window.draftOne?.onPluginsChanged) return;
    return window.draftOne.onPluginsChanged(() => {
      void refreshPlugins();
    });
  }, [refreshPlugins]);

  return useMemo(() => {
    const active = plugins.filter((item) => item.enabled && !item.error);
    const workspaceViews = active.flatMap((item) =>
      item.views.filter((view) => view.slot === "workspace-mode"),
    );
    const studioEnabled = workspaceViews.some((view) => view.id === "studio");
    const stylePluginEnabled = active.some(
      (item) => item.id === "style-engine" || item.permissions.includes("register:style") || item.styles.length > 0,
    );
    const styles = active.flatMap((item) => item.styles);
    const exporters = active.flatMap((item) => item.exporters);
    const slashCommands = active.flatMap((item) => item.slashCommands);
    const selectionActions = active.flatMap((item) => item.selectionActions);
    return {
      plugins,
      hasHostApi,
      setPlugins,
      refreshPlugins,
      workspaceViews,
      studioEnabled,
      stylePluginEnabled,
      styles,
      exporters,
      slashCommands,
      selectionActions,
    };
  }, [plugins, hasHostApi, refreshPlugins]);
}
