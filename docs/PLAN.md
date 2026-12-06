# Draft One：微内核与多插件化内容工作台开发规划（PLAN）

> **核心定位**：面向本地优先创作者的「有个人风格的半自动化内容创作工作台」。  
> **架构哲学**：**Clean Core + Everything is Plugins** —— 保持微内核底座极简、稳固、克制；把风格画像、外部知识源、创作工作流与渠道分发全部做成可随时开关、热插拔和替换的本地文件夹插件。

---

## 1. 产品定位与核心设计原则

1. **干净微内核底座（Clean Core）**
   底座只承担四项不可下放的基础能力，关掉所有插件后仍是一个完整、安静、不卡顿的本地写作与原位审校工具：
   - 本地 Markdown 文库存储、内存检索索引与版本快照保护
   - 编辑器（Milkdown）与段落级原位 Diff 引擎
   - 基础 Agent 会话生命周期与多模型连接管理
   - 插件宿主、插槽注册表与权限隔离协议

2. **万物皆插件（Everything is Plugins）**
   - 所有上层业务能力——包括现有已经做出的 **Studio 看板**、**写作风格预设**、**多平台导出**，以及后续的 **Obsidian / Zotero 只读挂载**、**选题简报与大纲流水线**、**小红书/抖音派生器**——全部作为独立插件运行在标准插槽上。
   - **本地文件夹热插拔**：支持通过放进一个包含 `plugin.json` + Markdown/CSS 或轻量脚本的本地文件夹，零编译即可新增或覆盖同名内置插件。

3. **AI 权限铁律（Human-in-the-loop）**
   - 创作是人的事，Agent 和插件始终只是助手。
   - **禁止静默写盘**：任何插件、斜杠指令或 Agent 工具都**不得绕过内核直接修改用户草稿或外部知识库**。
   - 一切正文改动提案必须统一调用内核的 `proposeDraftEdit` 通道，在编辑器原位 Diff 呈现供用户逐段 Accept / Reject，并受版本时间线快照保护。

---

## 2. 仓库基线现状（Baseline）

- **代码分支与健康度**：当前位于 `feat/content-workbench` 分支，8 个测试文件（50 个用例）全部通过，Node 与 Web 双端 TypeScript 编译零报错。
- **已具备能力与当前耦合痛点**：
  - **原位 Diff 粒度受限**：`src/shared/draft-changes.ts` 与 `src/main/agent.ts` 已支持逐块接受/拒绝并重算偏移，但 `src/renderer/DraftPane.tsx`（`sameDocument`）与 `src/main/agent.ts`（`disk !== edit.originalContent`）仍以**整篇原文严格相等**校验快照，手改第 1 段一个字会导致整份建议全部作废；同时 `write_draft` 标记 `fullRewrite: true` 会退化为整篇单块替换。
  - **上层能力硬编码耦合在核心中**：`StudioView.tsx`（四栏看板）、`StylePresetsDialog.tsx`（静态规则 + 截断前 1200 字样文，规则在 `src/main/settings.ts` 写死）、`ExportDialog.tsx`（写死的 3 条平台改写 Prompt）直接耦合在 `App.tsx` 与 `agent.ts`。
  - **存储与检索短板**：暂无持久化版本历史时间线；`src/main/workspace.ts` 每次检索都全量遍历读盘；暂不支持挂载工作区外的 Obsidian / Zotero 目录。

---

## 3. 「微内核 + 本地双模插件」架构设计

### 3.1 底座与插件边界划分

| 层级 | 所属模块 | 职责边界 |
| --- | --- | --- |
| **微内核底座（Core）** | `src/main/workspace.ts` + 增量索引 + `src/main/history.ts` | 本地 `library/`、`drafts/`、`published/` 读写、内存全文检索索引、`<workspace>/.draft-one/history/` 版本快照与回滚 |
| **微内核底座（Core）** | `src/shared/draft-changes.ts`、`src/renderer/draft-review.ts`、`DraftPane.tsx` | Milkdown 编辑器、段落级指纹锚定与局部失效、原位 Diff 审阅 UI |
| **微内核底座（Core）** | `src/main/agent.ts`、`src/main/settings.ts` | Pi SDK 会话状态、加密模型配置、基础读写与受控 `proposeDraftEdit` 通道 |
| **微内核底座（Core）** | `src/main/plugin-host.ts`、`src/renderer/plugin-registry.tsx`、`src/shared/plugin-types.ts` | 本地插件扫描、优先级覆盖、热重载、权限校验与 6 大 UI/Agent 插槽 |
| **默认/可扩展插件** | `studio-kanban` | 承接原 `StudioView` 四栏进度看板与灵感速记条 |
| **默认/可扩展插件** | `style-engine` | 声明式 `.md` 风格卡、AI 味禁词表、成稿风格提炼、拒绝反馈沉淀、文档级 `style` 绑定 |
| **扩展插件** | `external-sources` | 只读挂载外部本地目录（Obsidian Vault / Zotero 摘录），统一接入检索与 `@` 引用 |
| **扩展插件** | `workflow-automation` | 近期素材选题简报（`/brief`）、带出处大纲共创（`/outline`）、选区浮动改写动作 |
| **默认/可扩展插件** | `channel-distributors` | 可热替换的多渠道排版与派生副稿插件（小红书图文分页卡片、抖音小散文、公众号富文本） |

### 3.2 本地文件夹插件规范（声明式 + 脚本双模）

- **加载目录与覆盖优先级（由高到低）**：
  1. `<workspace>/.draft-one/plugins/<id>/`（工作区专属插件，**同名自动覆盖内置插件**）
  2. `<userData>/plugins/<id>/`（全局跨工作区用户插件）
  3. `resources/builtin-plugins/<id>/`（随应用分发的默认插件，可随时在面板关闭或被本地目录覆盖）
  - 配合 `fs.watch` 监听插件目录变动，实现修改即热重载。

- **双模实现形态**：
  1. **模式一：零代码声明式插件（`plugin.json` + Markdown / CSS）**
     无需写任何 JS/TS，仅编辑文件夹内配置与 `.md` 即可增删替换：
     - 写作风格卡：`styles/*.md`
     - 斜杠工作流指令：`commands/*.md`
     - 渠道导出/派生模板：`exporters/*.md` 与主题样式 `exporters/*.css`
     - 编辑器选区快捷动作：`selectionActions`
  2. **模式二：脚本增强插件（`main.mjs` / `renderer.mjs`）**
     通过受控 `PluginContext` 注册复杂交互：
     - `registerSourceProvider()`：接入自定义只读数据源
     - `registerAgentTool()`：向 Agent 暴露只读检索或分析工具
     - `registerView()`：向主工作台或侧栏挂载自定义 React 视图
     - `registerExporterView()`：注册带交互预览（如卡片分页、图片导出）的渠道面板

- **6 大标准扩展插槽（Slots）**：
  1. `sourceProviders`：只读外部素材源接入搜索、`@` 引用与 Agent 工具
  2. `promptContributors & styles`：动态注入个人风格准则、禁词约束与语感片段
  3. `agentTools & slashCommands`：扩展 Agent 能力与 `/brief`、`/outline` 等结构化流程
  4. `editorExtensions`：编辑器选中文本浮动动作条、温和禁词提示等辅助装饰
  5. `workspaceViews`：顶部模式栏主视图插槽（如 `studio-kanban`）
  6. `exporters`：多渠道排版渲染与只读派生副稿生成器

- **权限与安全护栏**：
  - 每个插件在 `plugin.json` 显式声明所需权限（如 `read:external-path`、`propose:draft-edit`、`register:view`）。
  - Electron 渲染进程保持 `sandbox: true, contextIsolation: true`，插件不直接持有 Node 原生写盘权限；写草稿建议一律经过内核 `ctx.proposeDraftEdit()` 校验并进入原位审核。

---

## 4. 分阶段实施路线图（逐项开发、逐项验收）

> **执行纪律**：严格按顺序一项一项推进，每完成一项并跑通对应验证后，再进入下一项。

### Phase 0：基线确认（动手前必做）

#### 0.1 运行与构建体检
- **解决什么问题**：确保改造前开发环境、测试与桌面构建链路处于完全可用状态。
- **完成标准（DoD）**：`npm test`、`npm run build` 全部通过；开发模式下打开工作区可正常编辑草稿、触发原位 Diff 审阅、检索文库。
- **验证方式**：执行 `npm test`、`npx tsc --noEmit`、`npm run build` 均以退出码 `0` 结束，无未处理运行时报错。

---

### Phase 1：夯实干净底座（先修核心短板，不急着堆上层功能）

#### 1.1 段落级原位 Diff 锚定与局部失效
- **解决什么问题**：消除“手改全文任意一处，整份 AI 建议全盘作废”的粗糙体验，同时解决 `write_draft` 全文重写无法逐段取舍的问题。
- **完成标准（DoD）**：
  1. 在 `src/shared/draft-changes.ts` 中为每条 `DraftChange` 增加原段落内容锚点/指纹与上下文定位信息；移除 `fullRewrite` 单块退化分支，全文改写同样按段落粒度拆分为 `DraftChange[]`。
  2. 在 `src/renderer/DraftPane.tsx` 与 `src/renderer/draft-review.ts` 中取消整篇 `stale` 锁死，改为逐块状态计算：用户手改第 A 段后，仅与第 A 段重叠且内容已变的建议块标记为“已过期（可单独忽略/重生成）”，未受影响的第 B、C 段建议自动重算偏移位置，保持原位高亮且支持单独或批量「接受其余有效修改」。
  3. 在 `src/main/agent.ts` 的 `reviewDraftEdit` 中校验目标段落锚点与最新文档状态而非整篇字符串全等，允许安全合并未冲突段落；若目标段自身在磁盘被外部修改，仍严格拒绝覆盖并报错提示。
- **验证方式**：
  - 新增 `src/shared/draft-changes.test.ts`，覆盖「手改前段后接受后段」「手改冲突段仅局部失效」「全文重写分段审阅」「外部并发修改同段拒绝写入」4 类单测。
  - 界面实测：生成 3 段 AI 修改建议，手改第 1 段内容后，验证第 1 段建议失效而第 2、3 段仍可正常点击「接受」并准确落盘。

#### 1.2 本地轻量版本时间线（Version History）
- **解决什么问题**：改稿误删或误点接受全部后缺少可回看、可一键回滚的本地保底机制。
- **完成标准（DoD）**：
  1. 新增 `src/main/history.ts` 及对应 IPC 接口，在 `<workspace>/.draft-one/history/<doc-path-hash>/` 保存时间戳快照与来源标签（触发点：接受 AI 修改前、手动保存里程碑、发布归档前、定时保存且内容有实质变化时）；单篇自动保留最近 50 份快照并做相同内容去重。
  2. 在 `DraftPane.tsx` 顶栏增加「历史版本」按钮，打开极简时间线抽屉，支持预览历史版本与当前草稿的段落级 Diff，点击「恢复到此版本」前自动为当前正文先拍一份保护快照。
- **验证方式**：
  - 新增 `src/main/history.test.ts`，验证快照写入、内容去重、50 份上限裁剪及恢复前保护快照生成。
  - 界面实测：连续改稿并接受一次 AI 修改后，打开时间线对比历史差异并成功无损回滚。

#### 1.3 文库内存增量索引（Search Index）
- **解决什么问题**：目前 `src/main/workspace.ts` 每次检索均全量扫描目录并逐一读盘，素材突破百篇或后续接入外部大库时会产生明显卡顿。
- **完成标准（DoD）**：
  1. 在主进程维护基于 `path + mtimeMs` 的内存文档索引（缓存标题、摘要、frontmatter 标签与小写检索文本）。
  2. 结合 `fs.watch` 与本地写操作钩子增量刷新单文件条目，保持现有检索打分与排序算法结果完全一致。
- **验证方式**：在 `src/main/workspace.test.ts` 新增 300+ 文档检索与单文件更新增量同步测试，验证未变更文件不重复触发磁盘读取。

---

### Phase 2：插件宿主微内核与存量功能插件化（Clean Core 重构）

#### 2.1 插件协议、宿主加载器与插件管理面板
- **解决什么问题**：建立“万物皆插件”的基础设施，使后续个人风格、外部素材和自动化能力都能以独立文件夹形式随时插拔和替换。
- **完成标准（DoD）**：
  1. 新增 `src/shared/plugin-types.ts`，定义 `PluginManifest`（`id`、`name`、`version`、`permissions`、声明式 `contributes`、脚本入口）与 6 大插槽类型契约。
  2. 新增 `src/main/plugin-host.ts` 与 `src/renderer/plugin-registry.tsx`，扫描内置目录、全局目录与工作区 `.draft-one/plugins/`，实现同 `id` 优先级覆盖、启停状态持久化、热重载及插件对写盘操作的受控拦截。
  3. Agent 会话构建时从 `plugin-host` 动态聚合所有启用插件提供的 Prompt 片段、Slash 指令与只读/提案型 Tool。
  4. 在 `SettingsDialog.tsx` 新增「插件（Plugins）」设置页，展示来源标签、权限与插槽说明、一键开关、手动重载以及「打开本地 plugins 目录」按钮。
- **验证方式**：
  - 新增 `src/main/plugin-host.test.ts`，覆盖声明式与脚本插件解析、工作区覆盖内置插件、启停状态切换、未声明权限拦截。
  - 界面实测：在 `.draft-one/plugins/` 放入一个声明式测试插件文件夹，无需重启应用即可在插件面板看到并触发其 Slash 指令。

#### 2.2 底座瘦身：将看板、基础风格与导出拆解为默认插件
- **解决什么问题**：把此前写死在 `App.tsx`、`ChatPane.tsx`、`settings.ts` 中的上层业务剥离出核心，验证微内核边界真实干净。
- **完成标准（DoD）**：
  1. 原 `StudioView` 迁出为默认插件 `builtin/studio-kanban`，通过 `workspaceViews` 插槽注入顶部模式栏；停用该插件后模式栏仅剩纯净的 `Writing` 与 `Library`。
  2. 原硬编码 `defaultWritingStyles` 与 `StylePresetsDialog` 迁出为默认插件 `builtin/style-engine`；首次运行自动将旧 `settings.json` 中的自定义风格迁移为本地 `.md` 风格卡文件，确保零数据丢失。
  3. 原 `ExportDialog` 迁出为默认插件 `builtin/channel-distributors`。
- **验证方式**：
  - 在插件面板逐一关闭全部 3 个默认插件，验证应用仅剩纯净编辑器 + 文库 + 基础对话且所有交互零报错；重新开启后功能恢复如初。
  - 更新并跑通 `src/renderer/App.test.tsx` 及全部回归测试。

---

### Phase 3：外部知识源与编辑器快捷动作插件（打通输入与改写体验）

#### 3.1 外部只读素材源插件（`external-sources`：直连 Obsidian / Zotero）
- **解决什么问题**：读书笔记在 Obsidian、论文摘录在 Zotero，无需手动复制粘贴多份文件即可在写稿时随时引用。
- **完成标准（DoD）**：
  1. 基于 `sourceProviders` 插槽实现 `external-sources` 插件，支持在插件配置中添加多个本地外部目录并设置来源别名（如 `Obsidian`、`Zotero`）。
  2. 外部目录内的 `.md` 文档以**只读（read-only）**标识纳入内存检索索引，可在文库中阅读、在对话输入框通过 `@` 提及、被 Agent `search_library` / `read_material` 检索并在引用时自动标注来源路径。
  3. 主进程与 UI 层面对外部目录文件物理禁止编辑、重命名、移动与删除，确保绝不污染原知识库。
- **验证方式**：
  - 单测验证外部目录文件可检索、`@` 引用正常，且调用写入/移动/删除方法会立即被只读守卫拒绝。
  - 实测挂载本地 Obsidian 测试目录，检索与 `@` 引用响应迅速且原目录文件修改时间未变。

#### 3.2 编辑器选区浮动动作条（Selection Action Slot）
- **解决什么问题**：改写局部段落时不必每次切回右侧对话框重新打字描述指令。
- **完成标准（DoD）**：
  1. 在 `MarkdownEditor.tsx` 选中非空正文时弹出克制的轻量浮动动作条插槽。
  2. 插件可在 `plugin.json` 中用 Markdown Prompt 模板零代码注册选区动作（默认内置「按当前风格润色」「精简去水」「查素材补论据」），点击后携带选区与当前激活风格向 Agent 发起局部改写，直接产出原位 Diff。
- **验证方式**：选中一段正文点击浮动动作按钮，验证准确触发 `edit_draft` 并仅对目标段产出原位建议；关闭对应插件后浮动动作自动消失。

---

### Phase 4：个人风格引擎插件升级（构建专属文风护城河）

#### 4.1 声明式风格卡、禁词表与文档级风格绑定
- **解决什么问题**：解决简单截取 1200 字原文导致“AI 腔压不住”、以及多篇不同平台草稿之间切换需要反复手动切风格的问题。
- **完成标准（DoD）**：
  1. 升级 `style-engine` 插件，每套风格对应一个可手动直接编辑的本地文件 `<workspace>/.draft-one/plugins/style-engine/styles/<slug>.md`，结构化包含：适用平台、行文与句式节奏准则、**AI 味禁词/禁用句式黑名单**、精选语感片段。
  2. 草稿 YAML frontmatter 支持 `style: <slug>`；切换不同草稿时编辑器底部与 Agent 自动切换至对应风格卡，并可选开启温和的“禁词高亮提示”。
- **验证方式**：手动修改 `.md` 风格卡中的禁词列表后立即热生效，下一轮改写不再出现禁用词；切换绑定了不同 `style` 的两篇草稿验证激活风格自动跟随。

#### 4.2 从成稿自动提炼风格 & 从“拒绝/手改”中学习
- **解决什么问题**：个人文风很难一次性写全，需要从自己满意的已发文章和日常修改偏好中持续沉淀。
- **完成标准（DoD）**：
  1. **成稿风格提炼器**：选择 3~5 篇 `published/` 或外部库满意旧文，由 Agent 分析句长分布、开头切入方式、常用过渡与克制程度，自动生成一份风格卡 `.md` 草案供审阅微调后保存。
  2. **Diff 拒绝反馈沉淀**：当用户在原位 Diff 点击「拒绝」或接受建议后紧接着手动改写该段时，出现不打扰的轻量操作「记入风格偏好」，将本次避坑规则提炼成一句话追加到当前风格卡（用户可随时在 `.md` 中删改）。
- **验证方式**：喂入 3 篇历史长文/笔记测试生成规范 `.md` 风格卡；模拟拒绝一条带有套话的改写并点击沉淀，验证规则被记录并在后续对话中生效。

---

### Phase 5：克制的半自动流水线与多渠道派生插件（打通选题到发布）

#### 5.1 前置半自动创作工作流插件（`workflow-automation`）
- **解决什么问题**：打通“攒了素材却不知先写哪篇”和“搭不出带真实论据的大纲”两个前期断点，同时严格保持人不失控。
- **完成标准（DoD）**：
  1. **近期素材选题简报（`/brief` 或工作台触发）**：扫描最近 7~14 天新增的速记与 Obsidian 外部素材，聚类生成 2~3 个可执行选题卡片（包含核心切入角度 + 关联本地笔记链接）；用户相中后一键新建 `idea` 草稿并自动 Pin 好关联素材。
  2. **带出处大纲共创（`/outline`）**：根据当前 Pin 的参考素材生成结构化 Markdown 大纲（每一节标注 `[素材标题](相对路径)` 论据锚点），通过原位 Diff 提交到草稿供用户删改确认，绝不越权直接扩写全文。
- **验证方式**：准备 5 篇跨主题测试素材运行 `/brief`，验证输出带真实链接的选题卡片并可一键建稿；运行 `/outline` 验证大纲经由原位 Diff 审阅后才落盘。

#### 5.2 个人渠道专属派生插件包（`channel-distributors` 升级）
- **解决什么问题**：一稿多发时（小红书图文分页、抖音小散文、公众号排版）手工拆版与排版繁琐，且希望平台模板能随时按文件夹增删改。
- **完成标准（DoD）**：
  1. 将导出界面重构为插件驱动的渠道列表，新增一个 `.md + .css` 文件夹即可增加一种输出格式；所有渠道派生器**严格只读原稿并生成独立副稿/预览，绝不改写原草稿**。
  2. 首批内置 3 个个人高频渠道插件模板：
     - **小红书图文卡片流**：拆解为「3 个封面钩子标题 + P2~P8 每页卡片正文（控制单页字数密度）+ 话题标签」，提供极简分页卡片预览并支持一键导出 PNG 卡片组 / 复制纯文本。
     - **抖音小散文派生器**：按呼吸感拆短句、去书面冗长从句、保留情绪留白，生成独立派生稿预览与复制。
     - **公众号 / 长文排版器**：支持通过本地 `.css` 文件热替换主题样式，一键复制带内联样式的富文本或导出独立 HTML。
- **验证方式**：新建一个自定义渠道模板文件夹验证导出窗自动出现；实测小红书卡片分页渲染与 PNG/HTML 导出、富文本复制全部可用，且原草稿内容与修改时间毫发无损。

---

## 5. 演进后目录结构预览

```text
WritingAgent/
├─ docs/
│  └─ PLAN.md                         # 本规划文档
├─ resources/
│  └─ builtin-plugins/                # 随应用分发的默认可插拔插件
│     ├─ studio-kanban/               # 看板视图与速记条插件
│     ├─ style-engine/                # 个人风格引擎（风格卡/提炼/禁词）
│     ├─ external-sources/            # Obsidian / Zotero 只读挂载插件
│     ├─ workflow-automation/         # /brief 选题简报 + /outline 大纲 + 选区动作
│     └─ channel-distributors/        # 小红书图文卡片 / 抖音散文 / 公众号排版
├─ src/
│  ├─ shared/
│  │  ├─ types.ts
│  │  ├─ draft-changes.ts             # 段落指纹锚定与局部失效 Diff 算法
│  │  ├─ frontmatter.ts
│  │  └─ plugin-types.ts              # 统一插件协议与 6 大插槽契约
│  ├─ main/
│  │  ├─ index.ts                     # IPC 路由与窗口生命周期
│  │  ├─ workspace.ts                 # 本地文档读写与内存增量检索索引
│  │  ├─ history.ts                   # 本地版本快照时间线与恢复保护
│  │  ├─ agent.ts                     # Pi SDK 运行时与受控 proposeDraftEdit 通道
│  │  ├─ plugin-host.ts               # 本地双模插件扫描、覆盖优先级与热重载
│  │  └─ settings.ts                  # 模型配置与加密密钥存储
│  └─ renderer/
│     ├─ App.tsx                      # 微内核外壳（只做布局与插槽装配）
│     ├─ MarkdownEditor.tsx           # 编辑器与选区动作插槽
│     ├─ DraftPane.tsx                # 逐段原位 Diff 审阅与历史抽屉
│     ├─ LibraryView.tsx              # 本地 + 只读外部库阅读视图
│     ├─ ChatPane.tsx                 # 基础对话、@ 引用与插件 Slash 指令
│     ├─ SettingsDialog.tsx           # 模型设置 + 插件管理面板
│     └─ plugin-registry.tsx          # 前端 UI 插槽挂载注册表
└─ <你的工作区>/
   ├─ library/                        # 本地素材、drafts/、published/
   └─ .draft-one/
      ├─ history/                     # 草稿版本快照（自动去重保留）
      └─ plugins/                     # 工作区本地插件（零代码增改 & 覆盖内置插件）
```
