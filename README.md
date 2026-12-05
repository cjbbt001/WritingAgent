中文版：[README.zh-CN.md](README.zh-CN.md)

# Draft One

**A Windows desktop workbench for writing, content creation, and manuscript production.**

Turn scattered notes, reference materials, and old articles into the starting point of your next manuscript. Draft One puts a local Markdown library, an editor, and a writing Agent in the same app — for writing articles, planning content, doing research, and preparing presentation manuscripts.

![Draft One searching planning notes beside the editor and organizing writing points](artifacts/ui/readme-writing.png)

*Using fictional community book-club material and a simulated model to demo the writing flow for a recruitment post.*

## From Material to Manuscript

| Writing stage | What Draft One does |
| --- | --- |
| Find material | Search notes, drafts, and old articles by title, path, or full text |
| Build structure | Let the Agent read the source text, organize key points, propose an outline, and cite materials with Markdown links |
| Write a first draft | Let the Agent write content into a Markdown draft and keep editing on the same page |
| Revise the manuscript | Select a passage and hand it to the Agent for polishing, review edits one by one, or switch to auto-apply |
| Collect the manuscript | Use "Mark as published" to archive a draft into the published area for future manuscripts to reference |

## Core Features

### Writing and conversation side by side

Drafts and sessions on the left, the main text in the middle, discussion with the Agent on the right. Sessions and drafts can be created independently, and the open draft and selected text can be provided to the Agent along with messages. The editor supports Markdown tables, task lists, pasted images, word count, and save status. Save manually with `Ctrl+S`; open manuscripts are also auto-saved on a timer.

### Review AI edits in place

Let the Agent polish a selected passage, add a section, or rewrite a whole article. **Review mode** shows the changes in the editor, so you can accept or reject them one by one. **Auto-apply mode** applies the changes directly. The Agent can read the three kinds of documents in the library, and write access is limited to the drafts area. The app checks for save conflicts to avoid overwriting content that was just changed in another editor.

![Agent's rewrite suggestions and review buttons below the draft text](artifacts/ui/readme-review.png)

### Keep material, drafts, and published work local

Pick an ordinary folder as your workspace. Materials go under `library/` and can be organized with subfolders. Drafts go in `library/drafts/`, published work in `library/published/`. All three kinds of documents can be edited, searched, and moved in the library, or opened quickly with `Ctrl+K`. After a manuscript is archived as published, the Agent can still retrieve and cite it in the next writing session.

![The local library showing material categories and a community book-club planning note](artifacts/ui/readme-library.png)

### Choose your own model and thinking level

Supports DeepSeek, OpenAI-compatible APIs, and local Ollama. Save multiple connection profiles, test connections, pull model lists or enter a model ID by hand, and switch models mid-conversation. Available thinking levels depend on the model configuration, and replies record the model and level actually used.

Manuscripts are saved locally as plain Markdown files, and API keys are encrypted with the system secure storage. When calling a remote model, the draft context and retrieved results needed for the current round are sent to the selected service.

## Quick Start

On Windows, prepare Node.js 22.19 or newer, then run the following commands in the repository directory.

```powershell
npm ci
npm run dev
```

On first launch, choose a local workspace. To use the Agent, add a model connection in Settings and test it, then open a draft and start writing.

`npm test` runs the tests, `npm run build` builds the app, and `npm run package` generates a Windows installer in the local `release/` folder.

## Progress and unfinished work

- **Current progress** · The Windows desktop prototype already runs material retrieval, draft generation, in-place review, and published archiving. It supports a Chinese UI, local manuscript management, custom models, and building a Windows installer.
- **To do** · Stronger material retrieval and ranking, reusable writing-style profiles, multi-platform content export, and a GitHub Release download entry.

The project uses Electron, React, TypeScript, Milkdown, and the Pi TypeScript SDK.
