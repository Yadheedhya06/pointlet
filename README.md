# Pointlet

Select part of a screen on macOS, describe a UI change, and see the result where you made the selection. Pointlet connects the page to a Git project and works with a coding agent you already use.

For example, select a heading and ask for left alignment. While the agent works, select the cards below and ask for tighter spacing. Review both changes together, retry one, then apply just the edits you want.

**Early development** · [Setup and usage](docs/guide.md) · [Roadmap](https://github.com/Yadheedhya06/pointlet/issues) · [MIT license](LICENSE)

## Try the sample project

Build from source on macOS with Git, Swift from Xcode Command Line Tools, Google Chrome, Node.js 24 and pnpm 9.12.3. The native helper targets macOS 14 or later. [Mac compatibility testing](https://github.com/Yadheedhya06/pointlet/issues/5) is ongoing.

```sh
git clone https://github.com/Yadheedhya06/pointlet.git
cd pointlet
pnpm install --frozen-lockfile
pnpm dev --mock
```

The first launch downloads Electron and installs the sample dashboard's dependencies. In the Orbit dashboard, press **Control–Shift–Space** and select **Monthly requests**. Try “Reduce the padding in this card to match the compact card below.” Press **Enter** to see a simulated edit. The demo uses a mock provider.

## Edit your own project

1. Quit the demo from the menu bar. Install and sign in to a supported coding agent such as Codex or Claude Code.
2. Run `pnpm dev`. Pointlet starts in the menu bar. Choose **Open Pointlet** to check your editor and project settings.
3. Allow Accessibility and Screen Recording when macOS requests them. Hold **S** and drag over the part of the interface you want to change.
4. Check the selected project and agent. Describe the change and press **Enter**. The activity indicator opens **Changes**, where you can review individual requests.
5. Use **Keep** to compare edits in the current preview. **Retry** asks for a variation. **Previous version** restores the prior result. **Discard** removes an edit.

**Check the destination before using Deploy.** It can write to the original local project or push a commit to GitHub. Keep and preview are temporary. Closing or reloading the source page can clear pending changes. Without a connected project, Pointlet can show a visual mockup with deployment disabled.

## What leaves your Mac

A live request can send the selected image, the visible page, a full-page capture and source context to your chosen provider. Account usage may apply. Keep sensitive content off screen. The **Screenshot** action saves the entire display.

Use trusted projects. Pointlet prepares edits in an isolated Git worktree, and project installs or builds can run code on your Mac. Read the [guide to capture, review and local storage](docs/guide.md) before using a real project.

## Contribute

The [issue tracker](https://github.com/Yadheedhya06/pointlet/issues) covers the editing experience, project matching, resource use, session cleanup and launch plans. When reporting a bug, include your macOS version, chip, display setup, agent and steps to reproduce it on a sample project. Remove personal information from screenshots and logs.

For type checking and the full test suite, install the Codex CLI. The development setup uses version 0.179.0 to generate protocol types locally.

```sh
pnpm protocol
pnpm test
```

The [verification guide](docs/guide.md#verification) explains the native checks and which commands consume live agent usage.

## License

Pointlet is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies, provider icons and model metadata.
