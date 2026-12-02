/** Authenticated host content. No browser-provided notes, URL crawling or model-selected sources. */
export type ClyTeachingMaterial = {
  id: string
  title: string
  content: string
  /** Explicit host assertion that this excerpt is safe before answer reveal. */
  access: 'hint' | 'explain'
}
export type ClyMaterialsStatus = 'included' | 'question_only' | 'not_configured'
export const CLY_MATERIAL_LIMITS = Object.freeze({ count: 6, id: 256, title: 160, content: 4_000, totalContent: 12_000 })

export class ClyMaterialError extends Error {
  constructor(readonly code: 'MATERIALS_INVALID' | 'MATERIALS_TOO_LARGE' | 'SITE_NOTES_NOT_CONFIGURED' | 'SITE_MATERIALS_UNAVAILABLE') {
    super(code === 'SITE_NOTES_NOT_CONFIGURED' ? 'The website notes source has not been connected.'
      : code === 'SITE_MATERIALS_UNAVAILABLE' ? 'The website teaching material could not be loaded.'
        : 'The website teaching material needs valid, bounded excerpts.')
  }
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)) throw new ClyMaterialError('MATERIALS_INVALID')
  return value.trim()
}

/** Project explicit fields and enforce limits before content enters a signed token. */
export function checkedTeachingMaterials(value: unknown, mode: 'hint' | 'explain'): ClyTeachingMaterial[] {
  if (!Array.isArray(value) || value.length > CLY_MATERIAL_LIMITS.count) throw new ClyMaterialError('MATERIALS_TOO_LARGE')
  const ids = new Set<string>()
  let chars = 0
  const result: ClyTeachingMaterial[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new ClyMaterialError('MATERIALS_INVALID')
    const row = entry as Record<string, unknown>
    if (row.access !== 'hint' && row.access !== 'explain') throw new ClyMaterialError('MATERIALS_INVALID')
    if (mode === 'hint' && row.access !== 'hint') continue
    const item: ClyTeachingMaterial = {
      id: text(row.id, CLY_MATERIAL_LIMITS.id), title: text(row.title, CLY_MATERIAL_LIMITS.title),
      content: text(row.content, CLY_MATERIAL_LIMITS.content), access: row.access,
    }
    if (/[\r\n\t]/u.test(item.id + item.title) || ids.has(item.id)) throw new ClyMaterialError('MATERIALS_INVALID')
    chars += item.content.length
    if (chars > CLY_MATERIAL_LIMITS.totalContent) throw new ClyMaterialError('MATERIALS_TOO_LARGE')
    ids.add(item.id); result.push(item)
  }
  return result
}

export type ClySiteNoteQuery = {
  userId: string
  contentUnitId: string
  contentFingerprint: string
  topic: string
  mode: 'hint' | 'explain'
  request: { domain: 'QA'; track: string; topicSlug: string; questionIndex: number }
    | { domain: 'CAT'; mockId: string; questionNumber: number }
}
export type ClySiteNoteResult = {
  /** question_only: a connected source returned no relevant authorized notes. */
  status: ClyMaterialsStatus
  materials: ClyTeachingMaterial[]
}
/** Use the website's own server notes loader, with its learner entitlement checks. */
export type ClySiteNoteResolver = (query: Readonly<ClySiteNoteQuery>) => Promise<ClySiteNoteResult>

export async function loadCheckedSiteNotes(
  resolver: ClySiteNoteResolver | undefined,
  query: ClySiteNoteQuery,
  { required = false }: { required?: boolean } = {},
): Promise<ClySiteNoteResult> {
  if (!resolver) {
    if (required) throw new ClyMaterialError('SITE_NOTES_NOT_CONFIGURED')
    return { status: 'not_configured', materials: [] }
  }
  let result: ClySiteNoteResult
  try { result = await resolver(Object.freeze({ ...query, request: Object.freeze({ ...query.request }) })) }
  catch { throw new ClyMaterialError('SITE_MATERIALS_UNAVAILABLE') }
  if (!result || !['included', 'question_only', 'not_configured'].includes(result.status)) throw new ClyMaterialError('MATERIALS_INVALID')
  if (result.status === 'not_configured' && required) throw new ClyMaterialError('SITE_NOTES_NOT_CONFIGURED')
  if (result.status !== 'included' && (!Array.isArray(result.materials) || result.materials.length)) throw new ClyMaterialError('MATERIALS_INVALID')
  const materials = checkedTeachingMaterials(result.materials, query.mode)
  return { status: result.status === 'included' && !materials.length ? 'question_only' : result.status, materials }
}

/** Reject conflicting source IDs or oversized excerpts instead of truncating equations. */
export function combineTeachingMaterials(questionMaterials: ClyTeachingMaterial[], noteMaterials: ClyTeachingMaterial[], mode: 'hint' | 'explain'): ClyTeachingMaterial[] {
  const byId = new Map<string, ClyTeachingMaterial>()
  for (const item of [...questionMaterials, ...noteMaterials]) {
    const existing = byId.get(item.id)
    if (existing && JSON.stringify(existing) !== JSON.stringify(item)) throw new ClyMaterialError('MATERIALS_INVALID')
    byId.set(item.id, item)
  }
  return checkedTeachingMaterials([...byId.values()], mode)
}
