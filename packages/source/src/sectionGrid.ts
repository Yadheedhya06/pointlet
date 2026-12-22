import type { Entry } from '../../instrumentation/src/sourceManifest'

export const gridMinWidth = 1001

// Columns × rows. Only explicit dimensions authorize a multi-rule layout.
export function gridRequest(instruction: string) {
  const match =
    instruction.match(/\b(\d+)\s*(?:x|×|by)\s*(\d+)\b/i) ??
    instruction.match(/\b(\d+)\s*columns?\s*(?:,|and|by|x)?\s*(\d+)\s*rows?\b/i)
  if (!match) return
  const columns = Number(match[1]),
    rows = Number(match[2])
  const side =
    instruction
      .match(/\b(left|right)\b/gi)
      ?.at(-1)
      ?.toLowerCase() ?? 'right'
  return { columns, rows, side, value: side + ':' + columns + 'x' + rows }
}

export function gridPlan(entry: Entry, instruction: string, width = Infinity) {
  const spec = gridRequest(instruction)
  if (!spec) return
  if (!entry.scopedSelector || !entry.grid) throw Error('GRID_SELECTION_REQUIRED')
  if (
    spec.columns < 1 ||
    spec.columns > 4 ||
    spec.rows < 1 ||
    spec.columns * spec.rows !== entry.grid.items
  )
    throw Error('GRID_SIZE_MISMATCH')
  if (width < gridMinWidth) throw Error('GRID_VIEWPORT_TOO_SMALL')
  return spec
}

export function gridCss(entry: Entry, spec: NonNullable<ReturnType<typeof gridRequest>>) {
  const root = entry.scopedSelector
  if (!root || !entry.grid) throw Error('GRID_SELECTION_REQUIRED')
  const { listBlock, tag } = entry.grid
  const list = root + ' > div:nth-child(' + listBlock + ')'
  const copy = root + ' > div:nth-child(' + (3 - listBlock) + ')'
  const listFirst = spec.side === 'left'
  const tracks = ['minmax(0, 5fr)', 'minmax(0, 7fr)']
  if (listFirst) tracks.reverse()
  return `@media (min-width: ${gridMinWidth}px) {
  ${root} {
    display: grid;
    grid-template-columns: ${tracks.join(' ')};
    align-items: center;
    gap: clamp(32px, 4vw, 72px);
  }
  ${copy} {
    grid-area: 1 / ${listFirst ? 2 : 1};
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 20px;
    min-width: 0;
  }
  ${list} {
    grid-area: 1 / ${listFirst ? 1 : 2};
    margin-top: 0;
    min-width: 0;
  }
  ${list} > ${tag} {
    display: grid;
    grid-template-columns: repeat(${spec.columns}, minmax(0, 1fr));
  }
}
`
}
