// Keep the same decision for any provider, marketplace or installation path.
// Each skill is evaluated separately, even in a design-focused plugin.
type Fields = Record<string, unknown>
export function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {}
}

function words(text: string) {
  return text
    .slice(0, 8192)
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// Methods and deliverables carry meaning without a literal "UI" or "UX" label.
const disciplines = [
  // Research, information architecture and interaction.
  /\b(?:ui ux|ux ui|uxr|user experience|user cent(?:er|re)d design|human computer interaction)\b/,
  /\b(?:usability|user research|research with users|user interviews?|interview(?:ing)? users|user testing|user personas?)\b/,
  /\b(?:heuristic evaluations?|cognitive walkthroughs?|card sorting|tree testing|information architecture|journey mapping|experience maps?)\b/,
  /\b(?:contextual inquir(?:y|ies)|diary stud(?:y|ies)|affinity mapping|service blueprints?|experience mapping)\b/,
  /\b(?:(?:user|task|onboarding|checkout|sign ?up|sign ?in|log ?in) (?:flows?|journeys?)|customer journeys?|interaction patterns?)\b/,
  /\b(?:wire ?fram(?:e[sd]?|ing)|micro ?copy|micro ?interactions?|empty states?|button (?:labels?|text)|tooltips?|validation messages?)\b/,
  /\b(?:(?:clickable|interactive|high fidelity|low fidelity) (?:prototypes?|mock ?ups?)|search screens|app screens?)\b/,

  // Inclusive design and interface writing.
  /\b(?:wcag(?:\d+)?|a11y|wai aria|screen readers?|keyboard navigation|focus (?:order|management|traps?)|colou?r contrast)\b/,
  /\b(?:touch targets?|tap targets?|contrast ratios?|reduced motion|aria (?:labels?|roles?))\b/,
  /\b(?:accessibility (?:audit|test|check|review|inspector|guidelines?)\w*|web accessibility)\b/,
  /\b(?:interaction|user interface|content|inclusive|web|website|responsive|mobile app|form) design(?:ers?)?\b/,
  /\b(?:product designers?|human cent(?:er|re)d design|interaction designers?|product design (?:system|critique|review|workflow)s?)\b/,
  // Layout, components, visual QA and implementation.
  /\b(?:design (?:components?|systems?|tokens?|to code|handoff)|component librar(?:y|ies)|pattern librar(?:y|ies))\b/,
  /\b(?:auto layout|responsive (?:layout|web|site|page)\w*|visual (?:hierarchy|regression)|screenshot to code)\b/,
  /\b(?:swift ?ui|jetpack compose|tailwind(?: ?css)?|shadcn|material design|story ?book components?)\b/,
  /\b(?:css (?:grid|flexbox|layouts?|animations?)|figma (?:components?|prototypes?|code connect|motion|auto layout))\b/,
  /\b(?:experiencia (?:de|del|do) usuario|experience utilisateur|interfaz de usuario|interface utilisateur)\b/,
  /benutzer(?:erfahrung|oberflache)|gebrauchstauglichkeit|пользовательский интерфейс|пользовательский опыт/,
  /用户体验|用戶體驗|用户界面|使用者介面|交互设计|界面设计|ユーザー体験|ユーザーインターフェース|사용자 경험|사용자 인터페이스/,
]

// A heatmap alone could be geographic, and a palette could be for a painting.
// Independent signals in the same description or tag list can establish purpose.
const relatedSignals = [
  [/\bsession (?:replays?|recordings?)\b/, /\b(?:heat ?maps?|click maps?|rage clicks?)\b/],
  [/\b(?:friction|abandonment|drop offs?)\b/, /\b(?:sessions?|click maps?|heat ?maps?|funnels?)\b/],
  [
    /\b(?:type scales?|font scales?|typography)\b/,
    /\b(?:spacing scales?|colou?r palettes?|palettes?|breakpoints?)\b/,
  ],
  [/\b(?:mobile|web|tablet|desktop)\b/, /\b(?:breakpoints?|mock ?ups?|navigation patterns?)\b/],
]
function corroborated(value: string) {
  return relatedSignals.some(([a, b]) => a.test(value) && b.test(value))
}

// A purpose needs both a design task and a relevant subject within a short span.
// "Review screen recordings" and "deploy a service via the UI" aren't design tasks.
const surfaces = [
  /\b(?:ui|ux|front ?ends?|user interfaces?|websites?|web (?:apps?|pages?)|landing pages?|mobile apps?)\b/,
  /\b(?:app (?:pages?|layouts?|navigation)|checkout|onboarding|navigation|page layouts?|dashboards?|widgets?)\b/,
  /\b(?:(?:react|vue|svelte|angular) components?|figma (?:nodes?|layers?|frames?)|designs? in figma)\b/,
  /\b(?:screens?(?! (?:record|candidates?|capture))|interfaces?|accessibility)(?! (?:api|control|automation))\b/,
]
const activities = [
  /\b(?:design(?:er|ing|s|ed)?|redesign\w*|build(?:ing|er)?|built|creat(?:e|es|ing)|generat(?:e|es|ing)|accessible|author(?:ing)?|craft\w*|implement\w*|prototyp\w*)\b/,
  /\b(?:refin\w*|polish\w*|improv\w*|audit\w*|critique\w*|evaluat\w*|test(?:s|ing)?|review\w*|research\w*)\b/,
  /\b(?:writ(?:er|ing)|copy|friction|inspiration|patterns?|layouts?|typography|responsive|spacing|styles?|motion|animations?)\b/,
]
const specialty =
  /\b(?:ui|ux|frontend|front end|typography|prototyping|css|storybook|user interfaces?|design ops)\b/
const otherMedia =
  /\b(?:slide decks?|presentations?|slides|spreadsheet\w*|pdfs?|social (?:media|campaign)|brand kits?|templates? from|(?:images?|videos?|photos?|assets?) for websites?|reference doc(?:ument)?s?)\b/

// Exclude incidental mentions before pairing a broad verb (e.g. "build")
// with a surface. A deployment target, input source or team isn't the output.
const indirect =
  /\b(?:(?:via|through|using|from|inputs?|open|without|no) (?:the |a |an )?(?:websites?|web ui|ui|user interface)|(?:ui|ux|frontend) (?:teams?|departments?|engineers?))\b/g
const infrastructure =
  /\b(?:infrastructure|api integrations?|(?:database|command line|network|programming|hardware) interfaces?|deployment pipelines?)\b/

function relevant(text: string, field: 'label' | 'keywords' | 'description') {
  const value = words(text)
  if (!value) return false
  if (
    field !== 'description' &&
    /\b(?:front ?end|ui|ux) (?:deployment|deploy|scraper|automation|backup)\b/.test(value)
  )
    return false
  if (field !== 'description' && specialty.test(value)) return true
  if (
    field === 'label' &&
    /^(?:figma|penpot|accessibility|product design|visual design|interaction design)$/.test(value)
  )
    return true
  if (
    field === 'description' &&
    otherMedia.test(value) &&
    !/\b(?:ui|ux|user experience|user interface)\b/.test(value)
  )
    return false
  if (disciplines.some((rule) => rule.test(value)) || corroborated(value)) return true

  const purpose = value.replace(indirect, ' ')
  if (infrastructure.test(purpose)) return false
  for (const subject of surfaces) {
    const match = subject.exec(purpose)
    if (!match) continue
    const context = purpose.slice(Math.max(0, match.index - 48), match.index + match[0].length + 48)
    if (activities.some((rule) => rule.test(context))) return true
  }
  return false
}

const labels = [
  'name',
  'title',
  'displayName',
  'display_name',
  'category',
  'categories',
  'tags',
  'topics',
  'keywords',
]
const descriptions = [
  'description',
  'shortDescription',
  'short_description',
  'short-description',
  'longDescription',
  'long_description',
  'summary',
]
const exclusion = /\b(?:do not|don't|not for|never use|instead of|unrelated to|exclude[sd]?)\b/i

export function designRelated(...metadata: Fields[]) {
  for (const item of metadata) {
    for (const group of [item, fields(item.interface), fields(item.metadata)]) {
      for (const key of labels) {
        const data = group[key]
        if (typeof data === 'string' && relevant(data, 'label')) return true
        if (!Array.isArray(data)) continue
        const tags = data.slice(0, 128).filter((entry): entry is string => typeof entry === 'string')
        const kind = key === 'keywords' && tags.length > 1 ? 'keywords' : 'label'
        if (tags.some((tag) => relevant(tag, kind)) || corroborated(words(tags.join(' ')))) return true
      }
      for (const key of descriptions) {
        const description = group[key]
        if (typeof description !== 'string') continue
        for (const clause of description.slice(0, 8192).split(/[.!?;\n。！？]/u))
          if (relevant(clause.split(exclusion, 1)[0], 'description')) return true
      }
    }
  }
  return false
}
