import type { RelativePath } from './index'
export function relative(p: string) {
  if (
    !p ||
    p.startsWith('/') ||
    /[:\\\u0000-\u001f]/.test(p) ||
    p.split('/').some((x) => !x || x === '.' || x === '..' || /^(\.git|node_modules|\.env.*)$/i.test(x))
  )
    throw Error('PATH_OUTSIDE_WORKSPACE')
  return p as RelativePath
}
