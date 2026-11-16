# Writing Agent

Windows-first Electron + React desktop writing workspace with a local Markdown library, Milkdown editor, and Pi agent runtime.

```powershell
npm install
npm run dev
```

Choose a workspace folder. Materials live in `library/`, editable drafts in `library/drafts/`, and completed writing in `library/published/`. Writing and Library switch using the horizontal icons beside the sidebar heading. The library does not invoke a model. Writing places the editor in the center and the Agent on the right; the panel icon hides and restores the Agent without losing its input.

The composer includes the workspace selector, model ID, and thinking level. The bottom-left settings button configures DeepSeek or a custom OpenAI-compatible endpoint. API keys are encrypted using Electron safeStorage. Actual reasoning support and the effective level depend on the selected model and provider.

In settings, **Fetch models** requests the current endpoint's `/models` catalog using the entered URL and API key. Choose a returned ID and save to make the catalog available in the composer. Model names remain the exact IDs returned by the endpoint; manual IDs remain supported when a provider has no model catalog. Fetching does not change the selected model or save settings automatically. Runtime identity in the system prompt identifies Writing Agent, Pi, and the configured provider/model ID; it does not claim to verify a provider's underlying model weights.

Drafts save automatically and with Ctrl+S or the editor's save button. File rename, deletion, and “Mark published” are available in Library. Publishing moves a draft into `published/`; the agent cannot write there. If a draft changes externally, clean editors reload it and conflicting saves are rejected.

```powershell
npm test
npm run build
npm run package
```

Tests cover path boundaries, linked directories, full-text search, save conflicts, file management, secret storage, Strict Mode streaming, composer controls, and a complete Pi run using a local simulated model.

For background renderer checks, run the app with a local debugging port:

```powershell
$env:REMOTE_DEBUGGING_PORT = '9229'
npm run dev
# In another terminal:
node scripts/verify-renderer.mjs
```

The script checks Writing and Library at 1440×900 and 1280×800 and writes screenshots into `artifacts/ui/`.
