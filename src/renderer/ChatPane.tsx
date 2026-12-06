import { AtSign, PanelRightClose, Paperclip, PenLine, Send, Square } from "lucide-react";
import type { PluginSlashCommand } from "../shared/plugin-types";
import type {
  AgentMessage,
  ChatSessionSummary,
  DraftEditMode,
  MarkdownFile,
  ModelSummary,
  ThinkingLevel,
  WritingStyle,
} from "../shared/types";
import { useLanguage } from "./i18n";
import { useId, useState, type RefObject } from "react";
import ReactMarkdown from "react-markdown";

export const thinkingLabels: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

function responseLabel(message: Pick<AgentMessage, "model" | "thinkingLevel">, t: (text: string) => string): string {
  return [message.model || t("Model"), message.thinkingLevel && t(thinkingLabels[message.thinkingLevel])]
    .filter(Boolean)
    .join(" · ");
}

interface Props {
  showAgent: boolean;
  hideAgent: () => void;
  session: ChatSessionSummary | null;
  sessions: ChatSessionSummary[];
  resumeSession: (session: ChatSessionSummary) => void;
  renameSession: (title: string) => void;
  openSessionMenu: (x: number, y: number, session: ChatSessionSummary) => void;
  openGeneralSettings: () => void;
  turns: (AgentMessage & { id: string })[];
  running: boolean;
  streamText: string;
  streamThinking: string;
  showThinking: boolean;
  activeResponse: Pick<AgentMessage, "model" | "thinkingLevel">;
  toolLabel: string;
  error: string;
  endOfChat: RefObject<HTMLDivElement | null>;
  activeDraft: MarkdownFile | null;
  allFiles: MarkdownFile[];
  pinnedFiles: MarkdownFile[];
  onPinFile: (path: string) => void;
  onUnpinFile: (path: string) => void;
  styles: WritingStyle[];
  activeStyleId: string | null;
  stylePluginEnabled?: boolean;
  pluginSlashCommands?: PluginSlashCommand[];
  onRunPluginCommand?: (prompt: string) => void;
  onChangeStyle: (styleId: string | null) => void;
  onOpenStyles: () => void;
  selectionReference: { text: string } | null;
  composerInput: RefObject<HTMLTextAreaElement | null>;
  input: string;
  modelSummary: ModelSummary | null;
  switchingModel: boolean;
  draftEditMode: DraftEditMode;
  setDraftEditMode: (mode: DraftEditMode) => void;
  setInput: (text: string) => void;
  openSource: (href: string) => void;
  send: () => void;
  createSession: () => void;
  setThinking: (level: ThinkingLevel) => void;
  changeModel: (profileId: string, model: string) => void;
  openSettings: () => void;
  clearSelection: () => void;
}

export function ChatPane({
  showAgent,
  hideAgent,
  session,
  sessions,
  resumeSession,
  renameSession,
  openSessionMenu,
  openGeneralSettings,
  turns,
  running,
  streamText,
  streamThinking,
  showThinking,
  activeResponse,
  toolLabel,
  error,
  endOfChat,
  activeDraft,
  allFiles,
  pinnedFiles,
  onPinFile,
  onUnpinFile,
  styles,
  activeStyleId,
  stylePluginEnabled = true,
  pluginSlashCommands = [],
  onRunPluginCommand,
  onChangeStyle,
  onOpenStyles,
  selectionReference,
  composerInput,
  input,
  modelSummary,
  switchingModel,
  draftEditMode,
  setDraftEditMode,
  setInput,
  openSource,
  send,
  createSession,
  setThinking,
  changeModel,
  openSettings,
  clearSelection,
}: Props) {
  const t = useLanguage();
  const commandList = useId();
  const mentionList = useId();
  const [commandIndex, setCommandIndex] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [commandStatus, setCommandStatus] = useState("");
  const [dismissedCommand, setDismissedCommand] = useState("");
  const [dismissedMention, setDismissedMention] = useState("");
  const [command, ...queryParts] = input.trimStart().split(/[ \t]+/);
  const query = queryParts.join(" ").trim();
  const levels = modelSummary?.thinkingLevels ?? (["off"] as const);
  const lastReply = turns.filter((turn) => turn.role === "assistant" && turn.text).at(-1)?.text;
  const sessionTitle = (item: ChatSessionSummary) => t(item.title.split("\n\n<writing-context>")[0] || "New session");
  const activeStyle = styles.find((item) => item.id === activeStyleId) ?? null;

  const commands = [
    { key: "/new", detail: t("New session"), run: createSession },
    { key: "/model", detail: t("Switch model"), run: () => openChoices("/model") },
    { key: "/thinking", detail: t("Thinking strength"), run: () => openChoices("/thinking") },
    { key: "/resume", detail: t("Open a session"), run: () => openChoices("/resume") },
    ...(session ? [{ key: "/name", detail: t("Rename session"), run: () => renameSession(query) }] : []),
    ...(lastReply
      ? [
          {
            key: "/copy",
            detail: t("Copy last reply"),
            run: () => {
              void navigator.clipboard.writeText(lastReply).then(
                () => setCommandStatus(t("Reply copied")),
                () => setCommandStatus(t("Could not copy reply")),
              );
            },
          },
        ]
      : []),
    { key: "/settings", detail: t("Settings"), run: openGeneralSettings },
    ...pluginSlashCommands.map((cmd) => ({
      key: cmd.command,
      detail: t(cmd.title),
      run: () => {
        const extra = query ? `\n\n${query}` : "";
        onRunPluginCommand?.(`${cmd.promptTemplate}${extra}`);
      },
    })),
  ];

  function openChoices(name: string) {
    setInput(name + " ");
    setCommandIndex(0);
    setDismissedCommand("");
    composerInput.current?.focus();
  }

  let choices = commands.filter((item) => item.key.startsWith(command));
  if (queryParts.length) {
    if (command === "/model") {
      choices = (modelSummary?.profiles || []).flatMap((profile) =>
        [...new Set([profile.model, ...profile.availableModels])].map((model) => ({
          key: model,
          detail: profile.name,
          run: () => changeModel(profile.id, model),
        })),
      );
    } else if (command === "/thinking") {
      choices = levels.map((level) => ({
        key: level,
        detail: t(thinkingLabels[level]),
        run: () => setThinking(level),
      }));
    } else if (command === "/resume") {
      choices = sessions
        .filter((item) => item.id !== session?.id)
        .map((item) => ({
          key: sessionTitle(item),
          detail: new Date(item.updatedAt).toLocaleDateString(),
          run: () => resumeSession(item),
        }));
    } else {
      choices = choices.filter((item) => item.key === command && (!query || command === "/name"));
    }
    if (command !== "/name") {
      choices = choices.filter(
        (item) =>
          (item.key + " " + item.detail).toLocaleLowerCase().includes(query.toLocaleLowerCase()) ||
          (item.detail + "/" + item.key).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      );
    }
  }
  const choosing = !running && !switchingModel && command.startsWith("/") && !input.includes("\n");
  const choiceMode = queryParts.length > 0 && ["/model", "/thinking", "/resume"].includes(command);
  const showCommands = choosing && dismissedCommand !== input && (choices.length > 0 || choiceMode);
  const selectedIndex = Math.min(commandIndex, choices.length - 1);

  // @ mention reference picker
  const mentionMatch = !choosing && !running ? input.match(/(?:^|\s)@([^\s@]*)$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1].toLocaleLowerCase() : "";
  const pinnedSet = new Set(pinnedFiles.map((file) => file.path));
  const mentionCandidates = mentionMatch
    ? allFiles
        .filter((file) => file.path !== activeDraft?.path && !pinnedSet.has(file.path))
        .filter((file) =>
          !mentionQuery ||
          `${file.title} ${file.path} ${(file.tags || []).join(" ")}`.toLocaleLowerCase().includes(mentionQuery),
        )
        .slice(0, 8)
    : [];
  const showMentions = Boolean(mentionMatch) && dismissedMention !== input && mentionCandidates.length > 0;
  const selectedMentionIndex = Math.min(mentionIndex, Math.max(0, mentionCandidates.length - 1));

  function pickMention(file: MarkdownFile) {
    onPinFile(file.path);
    setInput(input.replace(/(?:^|\s)@([^\s@]*)$/, (match) => (match.startsWith(" ") ? " " : "")).trimStart());
    setMentionIndex(0);
    setDismissedMention("");
    composerInput.current?.focus();
  }

  function runCommand(item: (typeof commands)[number]) {
    setInput("");
    setCommandIndex(0);
    setCommandStatus("");
    item.run();
  }

  function submit() {
    if (showMentions && mentionCandidates[selectedMentionIndex]) {
      pickMention(mentionCandidates[selectedMentionIndex]);
      return;
    }
    const selected = showCommands ? choices[selectedIndex] : choices.find((item) => !choiceMode && item.key === command);
    if (choosing && selected) runCommand(selected);
    else if (!choiceMode) send();
  }

  return (
    <section className="chat-pane" hidden={!showAgent} aria-label={t("Draft One conversation")}>
      <header className="pane-header agent-pane-header">
        <div
          className="pane-title"
          onContextMenu={(event) => {
            if (!session) return;
            event.preventDefault();
            openSessionMenu(event.clientX, event.clientY, session);
          }}
        >
          <span>{session ? sessionTitle(session) : t("Agent")}</span>
        </div>
        <button className="icon-button" aria-label={t("Hide Agent")} title={t("Hide Agent")} onClick={hideAgent}>
          <PanelRightClose size={16} />
        </button>
      </header>

      <div className="conversation-scroll">
        {!turns.length && !running ? (
          <div className="conversation-empty">
            <span className="empty-glyph">
              <PenLine size={17} />
            </span>
            <h1>{t("What are you working on?")}</h1>
          </div>
        ) : (
          <div className="turn-list">
            {turns.map((turn) => (
              <article key={turn.id} className={`turn ${turn.role}`}>
                <div className="turn-role">{turn.role === "user" ? t("You") : responseLabel(turn, t)}</div>
                {showThinking && turn.thinking && (
                  <details className="thinking-block">
                    <summary>{t("Thinking process")}</summary>
                    <div>{turn.thinking}</div>
                  </details>
                )}
                <div className="turn-content">
                  <ReactMarkdown
                    skipHtml
                    components={{
                      a: ({ href, children }) => (
                        <a
                          href={href}
                          onClick={(event) => {
                            event.preventDefault();
                            if (href) void openSource(href);
                          }}
                        >
                          {children}
                        </a>
                      ),
                    }}
                  >
                    {turn.text}
                  </ReactMarkdown>
                </div>
              </article>
            ))}
            {(running || streamText) && (
              <article className="turn assistant">
                <div className="turn-role">{responseLabel(activeResponse, t)}</div>
                {showThinking && streamThinking && (
                  <details className="thinking-block">
                    <summary>{t("Thinking")}</summary>
                    <div>{streamThinking}</div>
                  </details>
                )}
                {toolLabel && (
                  <div className="tool-activity">
                    <span className="activity-dot" />
                    {t(toolLabel)}
                  </div>
                )}
                <div className="turn-content">
                  <ReactMarkdown skipHtml>{streamText}</ReactMarkdown>
                  <span className="stream-caret" />
                </div>
              </article>
            )}
            <div ref={endOfChat} />
          </div>
        )}
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
      </div>

      <div className="composer-wrap">
        {activeDraft && (
          <div className="draft-context">
            <Paperclip size={13} />
            <span>{activeDraft.name}</span>
          </div>
        )}
        {pinnedFiles.length > 0 && (
          <div className="pinned-context-row" aria-label={t("Reference materials")}>
            {pinnedFiles.map((file) => (
              <span key={file.path} className="pinned-context-pill">
                <AtSign size={11} />
                <span>{file.title}</span>
                <button
                  type="button"
                  aria-label={`${t("Remove reference")} ${file.title}`}
                  onClick={() => onUnpinFile(file.path)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {selectionReference && (
          <div className="selection-reference">
            <details>
              <summary>{t("Selected passage")}</summary>
              <blockquote>{selectionReference.text}</blockquote>
            </details>
            <button
              className="icon-button"
              aria-label={t("Remove selected passage reference")}
              onClick={() => clearSelection()}
            >
              ×
            </button>
          </div>
        )}

        <div className="composer">
          {showCommands && (
            <div className="composer-commands" id={commandList} role="listbox" aria-label={t("Slash commands")}>
              {choices.map((item, index) => (
                <button
                  key={index}
                  id={commandList + "-" + index}
                  type="button"
                  role="option"
                  aria-selected={index === selectedIndex}
                  tabIndex={-1}
                  onMouseEnter={() => setCommandIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => runCommand(item)}
                >
                  <code>{item.key}</code>
                  <span>{item.detail}</span>
                </button>
              ))}
              {!choices.length && <div className="list-empty">{t("No matching options")}</div>}
            </div>
          )}
          {showMentions && (
            <div className="composer-commands" id={mentionList} role="listbox" aria-label={t("Reference materials")}>
              {mentionCandidates.map((file, index) => (
                <button
                  key={file.path}
                  id={mentionList + "-" + index}
                  type="button"
                  role="option"
                  aria-selected={index === selectedMentionIndex}
                  tabIndex={-1}
                  onMouseEnter={() => setMentionIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickMention(file)}
                >
                  <code>@{file.title}</code>
                  <span>{file.path}</span>
                </button>
              ))}
            </div>
          )}

          <textarea
            ref={composerInput}
            rows={1}
            value={input}
            aria-controls={showCommands ? commandList : showMentions ? mentionList : undefined}
            aria-activedescendant={
              showCommands && selectedIndex >= 0
                ? commandList + "-" + selectedIndex
                : showMentions && selectedMentionIndex >= 0
                  ? mentionList + "-" + selectedMentionIndex
                  : undefined
            }
            onChange={(event) => {
              setDismissedCommand("");
              setDismissedMention("");
              setCommandIndex(0);
              setMentionIndex(0);
              setCommandStatus("");
              setInput(event.target.value);
              event.currentTarget.style.height = "auto";
              event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 180)}px`;
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape" && (showCommands || showMentions)) {
                event.preventDefault();
                event.stopPropagation();
                if (showCommands) setDismissedCommand(input);
                if (showMentions) setDismissedMention(input);
              }
              if (showMentions && mentionCandidates.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = (selectedMentionIndex + step + mentionCandidates.length) % mentionCandidates.length;
                setMentionIndex(next);
                document.getElementById(mentionList + "-" + next)?.scrollIntoView({ block: "nearest" });
                return;
              }
              if (showCommands && choices.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = (selectedIndex + step + choices.length) % choices.length;
                setCommandIndex(next);
                document.getElementById(commandList + "-" + next)?.scrollIntoView({ block: "nearest" });
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={t("Message Draft One")}
            aria-label={t("Message Draft One")}
          />
          {commandStatus && (
            <div className="composer-hint" role="status">
              {commandStatus}
            </div>
          )}
          <div className="composer-footer">
            <div className="composer-controls">
              {stylePluginEnabled && (
                <label className="composer-select-wrap style-control" title={t("Writing styles")}>
                  <span aria-hidden="true">{activeStyle ? activeStyle.name : t("Default style")}</span>
                  <select
                    className="composer-select style-select"
                    aria-label={t("Writing styles")}
                    value={activeStyleId ?? ""}
                    onChange={(event) => {
                      if (event.target.value === "__manage__") {
                        onOpenStyles();
                        return;
                      }
                      onChangeStyle(event.target.value || null);
                    }}
                  >
                    <option value="">{t("Default style")}</option>
                    {styles.map((style) => (
                      <option key={style.id} value={style.id}>
                        {style.name}
                      </option>
                    ))}
                    <option value="__manage__">{t("Manage styles…")}</option>
                  </select>
                </label>
              )}
              <label className="composer-select-wrap model-control" title={modelSummary?.activeProfileName}>
                <span aria-hidden="true">{modelSummary?.model || "deepseek-flash"}</span>
                <select
                  className="composer-select model-select"
                  aria-label={t("Model")}
                  disabled={switchingModel}
                  value={JSON.stringify([modelSummary?.activeProfileId, modelSummary?.model])}
                  onChange={(event) => {
                    if (event.target.value === "settings") {
                      openSettings();
                      return;
                    }
                    const [profileId, model] = JSON.parse(event.target.value) as [string, string];
                    void changeModel(profileId, model);
                  }}
                >
                  {(modelSummary?.profiles || []).map((profile) => (
                    <optgroup key={profile.id} label={profile.name}>
                      {[...new Set([profile.model, ...profile.availableModels])].map((model) => (
                        <option key={model} value={JSON.stringify([profile.id, model])}>
                          {model}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="settings">{t("Manage profiles…")}</option>
                </select>
              </label>
              <label className="composer-select-wrap thinking-control-label" title={t("Thinking strength")}>
                <span aria-hidden="true">{t(thinkingLabels[modelSummary?.thinkingLevel || "off"])}</span>
                <select
                  className="composer-select thinking-select"
                  disabled={switchingModel || levels.length < 2}
                  aria-label={t("Thinking strength")}
                  value={modelSummary?.thinkingLevel || "off"}
                  onChange={(event) => void setThinking(event.target.value as ThinkingLevel)}
                >
                  {levels.map((level) => (
                    <option key={level} value={level}>
                      {t(thinkingLabels[level])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="composer-select-wrap edit-mode-control" title={t("Draft edit mode")}>
                <span aria-hidden="true">{t(draftEditMode === "auto" ? "Auto-write" : "Review")}</span>
                <select
                  className="composer-select edit-mode-select"
                  aria-label={t("Draft edit mode")}
                  value={draftEditMode}
                  onChange={(event) => setDraftEditMode(event.target.value as DraftEditMode)}
                >
                  <option value="review">{t("Review")}</option>
                  <option value="auto">{t("Auto-write")}</option>
                </select>
              </label>
            </div>
            <div className="composer-actions">
              {running ? (
                <button
                  className="send-button stop"
                  title={t("Stop response")}
                  onClick={() => {
                    if (session) void window.draftOne.stopAgent(session.id);
                  }}
                >
                  <Square size={13} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send-button"
                  title={t("Send message")}
                  disabled={!input.trim() || (choiceMode && (!showCommands || !choices.length))}
                  onClick={submit}
                >
                  <Send size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
