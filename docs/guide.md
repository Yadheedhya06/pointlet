# Using Pointlet on macOS

Start with the [setup instructions](../README.md#try-the-sample-project).

## Open settings when you need them

Choose **Open Pointlet** from the pink **p** icon in the Mac menu bar. Home shows the account tier, selection shortcut, screenshot folder, connected project and AI tools. The active editor is marked **In use**. Other usable editors are marked **Available**. Apps without an active adapter are marked **Detected**. Profile and custom UI skill preferences are local. Basic is informational. There is no checkout or Pointlet sign-in.

**Skills** and **Plugins** show local tools for UI and UX work, including user research, usability testing, accessibility, interface design and frontend implementation. Pointlet checks names, descriptions and tags locally when you open each page. It lists a plugin if the plugin itself or one of its skills qualifies. Each skill qualifies separately. Cached entries are labeled. A tool with too little descriptive metadata can be missed. Authors can add a specific tag like `ux-research` or `ui-design` to help Pointlet recognize it. This filter only affects what appears in Pointlet. It leaves installed tools and provider permissions unchanged.

## Select in another Mac window

Hold **S** and left-click or drag in the foreground window. To cancel, click outside the bar or press **Escape**. Click the provider logo to search models, choose an effort level or select a service tier when available. A grey folder means there is no known project yet. A pink folder shows a selected or recognized project. Click either to choose a Git folder. Press **Enter** to send. You can start another selection immediately after sending.

A circle at the bottom of the display shows progress. Its light moves while work is pending. A count appears for multiple requests, or for a single request alongside a red dot. One red dot means at least one preview is waiting for a decision. Hover to see progress and **Stop**. Click to open **Changes** and review or stop individual requests.

Pointlet processes edits to the same project in order. Different projects can run independently. While edits are active, requests from the same site can share the editor conversation across paths and tabs when the linked project, provider, model, effort and tier match. Loopback ports stay separate. A manually selected project takes precedence. Each request has its own captured selection and history.

For other windows on macOS 14 or newer, allow Accessibility and Screen Recording for the app macOS identifies. Use **Recheck screen permissions** in Pointlet’s menu to restart the helper independently. Leave your terminal and running sessions open. The native path captures your selection as shown. A browser submission can also include the visible page and the full document. Keep sensitive information off the page before submitting. The dedicated preview also supplies DOM, CSS and source context.

For a local site, Pointlet checks the listener. For a hosted site or Mac app, Pointlet looks for a saved mapping, then searches the Mac and writable GitHub repositories in parallel. A verified match stops the other search. A likely match pauses for your choice with a sound. Use the suggested project, choose another folder, paste a GitHub URL or continue without a project. Projects lists saved links and lets you unlink them. Local text recognition helps narrow possible matches. An ambiguous shortlist can use a short read-only Codex or Claude Code turn after Enter. Only the host or bundle ID and short candidate labels go into that lookup.

## When there is no project

Pointlet continues automatically. Your editor builds a visual mockup in a disposable folder using your instruction, the selected image and available page context. Pointlet renders the result offline in the original rectangle with scripts disabled. **Deploy** stays grey. You can still use **Retry** or **Screenshot**. The mockup may differ from a real implementation. A web project identified as backend-only or rejected by the editor as a mismatch is unlinked. A missing drive alone does not remove a saved link.

## Review on the page

Pointlet checks installed editors on launch and refreshes their models hourly while idle. Reopen the picker after five minutes or use **Refresh** to check sooner. Codex and Claude Code use their own model lists. Claude aliases that refer to one version share a row. The local editor supplies effort and speed choices. The public [T3 Code manifest](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/provider/model-manifest.json) adds labels and legacy status.

When a connected preview changes, Pointlet refreshes it from the same worktree. In a regular browser, Pointlet matches the capture to the same route rendered locally. A matching page gets a pink outline at the original selection. When a change moves other items, the preview also repaints the affected part of the visible page. For example, deleting a card shifts later cards into their new positions across both columns. The toolbar offers **Screenshot**, **Retry**, **Keep**, **Deploy** and **×**. If the window was in the background, return to it without scrolling. If the pixels no longer match, use **Open preview** when available. An overlay shows a local rendering and leaves the public site unchanged.

For sites with split frontend folders, Pointlet can follow a simple GET handler that imports HTML or find a single nested site in `frontend`, `client`, `site` or `web`. The local renderer reads shared assets from `public` and requests reduced motion for offscreen review. It does not run the site’s backend.

- **Keep**, clicking away, or starting a new selection removes the dashed frame and its controls. The edit stays in the local preview. Keep leaves the original project and GitHub untouched.
- **Changes → Review** brings an edit back into focus. **Retry** asks for another version of that edit. **Previous version** steps back one successful retry and preserves the other edits.
- **×** on the review toolbar or **Discard** in Changes removes that edit and all its retries. If edits conflict, Pointlet stops and asks you to resolve the dependent edit first.
- Switching tabs hides a regular browser overlay. Pointlet checks the original page and pixels before showing it again. The underlying site still handles clicks. Scrolling can hide an overlay until the original view matches again. Use **Open preview** when available to interact with the local page.
- Changes last for the current page session. Refreshing, leaving the URL or closing the source tab cancels its requests and clears its pending edits when macOS exposes the tab and document identity. Quitting Pointlet clears pending edits. Cleanup stops if it would overwrite conflicting work.

**Screenshot** saves a PNG of the entire display containing the selection at its current resolution. The saved image includes the edit, the original dashed border, and a small **pointlet.com** mark in the upper right. Pointlet leaves its controls out. **Other visible windows can appear in the file.** Check the picture before sharing. The full-display export stays on your Mac and is separate from editor input. Select the thumbnail to reveal it in Finder. The default folder is `~/Pictures/Pointlet`. Change it under **Home → Screenshots**. Basic includes the watermark. Watermark-free export is planned for a future upgrade.

Pointlet dismisses the active selection and discards its undeployed edit when it detects [standard Mac screenshot shortcuts](https://support.apple.com/en-us/102646). The system shortcut still runs. Timing, custom shortcuts, other capture tools and external cameras make complete capture prevention impossible.

**Deploy** applies only the chosen edit and its retries in one click. Other previews remain available. Pointlet checks that independent edits can be separated and recombined exactly, including changes in the same text file. Overlapping edits can block deployment. Hover to check the destination. For GitHub the commit goes to the detected production branch or the default branch when Pointlet cannot identify a production branch. The hosting service controls publication. For local Git projects without a GitHub remote, Pointlet updates the original folder without staging or committing. An intervening change to a reviewed file blocks the operation. Discard cannot retract a deployed change.

## What the editor receives

After Enter, Pointlet starts the editor in the matched isolated project folder. It sends the original instruction, the selection first, the page address without query or fragment, the revision and available source locations. The selection identifies the subject. The editor can adjust nearby elements, spacing, alignment and responsive layout to fit the whole section. Pointlet distinguishes the file served for the route from framework conventions and line matches. For a selection on a web page, the editor can also receive the following images.

- In a dedicated preview, Pointlet captures the visible page and full document at submission. Identical images are sent only once.
- In a regular Mac browser, Pointlet renders the same route in the isolated project for the full document. It also tries to capture the visible web area of the selected window. This additional live view requires the original window, page, geometry and pixels to match. It excludes browser controls and other windows. Pointlet omits it if the accessibility scan finds editable fields or cannot finish. Retry uses the updated draft.
- Full-document capture masks standard form controls, editable regions, marked private areas and embedded frames. A very large page may use a viewport image instead. Pointlet labels each image with its source and size. If a view is unavailable, the agent can still use the selection and repository. The operating system capture cannot guarantee that all private content is hidden.

Pointlet removes the wider input images from its attachment store when the turn ends. Pending requests and previews keep local image data for review, Retry and restoring earlier versions until the edit is cleared. The text record includes the instructions and source hints.

## Connect a website

Choose **Find website…** in the menu bar or **Projects** in Pointlet. Enter a local or hosted URL and choose the matching folder. The active preview already has a known working folder.

- For loopback addresses Pointlet looks up the listening process, its working directory and the enclosing Git project.
- For hosted websites Pointlet searches the configured project, local development folders and repositories available through the existing GitHub CLI. It compares exact domains, canonical links and GitHub homepages. Similar names are suggestions. A GitHub-only match has a separate **Clone and open** action.
- A website opens in a dedicated Chrome profile as a reference. Changes stay local. A connected preview opens after an edit. Other repositories receive an isolated draft from their committed base. Pointlet can serve a standalone static frontend on loopback without executing a newly discovered project’s build or server scripts. Projects that require their own backend, client login, a fresh compiled build or remote assets may need a trusted preview recipe.

## Try the synthetic fixture

The synthetic fixture installs independently from its own lockfile.

1. Run `pnpm dev --mock` for a simulation or `pnpm dev --fixture` for the live editor.
2. In the Orbit window press **Control–Shift–Space**. Click **Monthly requests** or drag over two cards for a region. Escape dismisses. Use Tab and Enter for keyboard selection.
3. In the simulator, **Details** shows selection and source evidence. Try “Reduce the padding in this card to match the compact card below. Keep the other cards unchanged.”
4. Press **Enter** to submit the crop and selected evidence to the indicated provider. In live mode this consumes the connected account. Nothing is submitted by hovering or cancelling.
5. Review the refreshed preview. In the mock harness **Keep change** saves the local draft. In live mode **Keep** leaves the preview in place. **Retry** continues the selection and **Previous version** steps back one result. Open **Conversation** for history and diff. Quit explicitly from the tray to stop owned processes.

## Local projects and storage

`pnpm dev --config /absolute/path/to/pointlet.local.json` accepts a trusted local recipe based on the [example](../examples/pointlet.project.example.json). Supply a Git root and app root. Choose the agent explicitly. The example uses mock mode. For React projects Pointlet starts Vite through its Node API, preserving the project plugins and injecting a development-only transform. It ignores the start argv in this lane. Use a reviewed project with nonproduction data, a conventional Vite install and no required secret files. Project code, installs and preview builds are trusted execution. Worktrees provide source isolation only.

Pointlet records sessions, checkpoints, the product worktree and a dedicated Chrome profile under ~/Library/Application Support/Pointlet. The committed base is pinned on first preparation. Local dirty edits are excluded. Images are transient in normal operation. The separate smoke harness retains local test evidence in .private/experiments and uses Pointlet Proof under Application Support. Keep never publishes or commits to the original repository.

## Verification

- `pnpm pointlet:doctor` checks the local account and model list without submitting a turn.
- `pnpm test` runs typecheck, unit, integration and installed Chrome tests.
- `pnpm test:adversarial` reruns the focused edge cases. They are included in the full suite.
- `pnpm test:proof` runs the full suite followed by the visible Mac smoke test. It does not call a live model.
- `pnpm test:smoke:mac` uses the actual shortcut, a visible dedicated Chrome window, simulated provider and isolated history. Run with the regular host quit so the shortcut is available.
- `pnpm test:live -- --config fixtures/proof.json --case TC-LIVE-001` submits **one real synthetic request**. No automatic repairs.
- `pnpm test:background:mac` checks an idle launch, saved project links and the Projects window without starting a preview or submitting a model request.
- `pnpm test:designer:mac` runs a simulated editor against temporary projects and exercises project choice, mismatch recovery, visual-only Retry, screenshot, queued edits, version recovery and selective local apply.
- `pnpm test:review:mac` verifies Mac selection, review size, full-display PNG pixels, dashed border, a second selection over a kept preview, same-URL tab isolation, navigation and stale-screen rejection in temporary Chrome tabs. It temporarily captures the selected display and deletes the PNG after checking it. Quit only the Pointlet host before running.
- `pnpm test:screen:mac` builds a temporary native app, sends a guarded S-drag to it and verifies text recognition and bundle mapping. Quit only the Pointlet host before running.
- `pnpm test:live:grid` sends “remove this” once to Claude Code on a synthetic two-column grid and checks the remaining items, reload and Undo.
- `pnpm test:live:claude` submits one synthetic compound edit via the installed Claude Code CLI and checks the rendered result and Undo.
- `pnpm test:live:direct` submits one compound request on a synthetic fixture. It measures the rendered changes and verifies Undo independently of Pointlet.
- `pnpm test:live:copy` separately submits **one real synthetic removal request** with the local Codex account, then verifies source, preview and Undo. Live commands consume account usage.
