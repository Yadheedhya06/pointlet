import { editors, type EditorId } from '../../contracts/src/providers'
export const additional = editors.filter(
  (id): id is Exclude<EditorId, 'codex' | 'claude'> => id !== 'codex' && id !== 'claude',
)
export type Additional = (typeof additional)[number]
