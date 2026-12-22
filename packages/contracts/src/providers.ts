export const names = {
  codex: 'Codex',
  claude: 'Claude Code',
  gemini: 'Gemini',
  grok: 'Grok Build',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  kiro: 'Kiro',
  pi: 'Pi',
  muse: 'Muse Code',
  fx: 'fx',
  copilot: 'GitHub Copilot',
  acp: 'Custom ACP',
}
export type EditorId = keyof typeof names
export const editors = Object.keys(names) as [EditorId, ...EditorId[]]
