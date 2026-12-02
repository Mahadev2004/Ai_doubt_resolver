export type MathSnippet = { id: string; latex: string; caption?: string }

/** Treat socket JSON as untrusted even though the server validates the TeX. */
export function readMathSnippets(value: unknown): MathSnippet[] | undefined {
  if (!Array.isArray(value) || value.length > 4) return undefined
  const ids = new Set<string>()
  let total = 0
  const result: MathSnippet[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(record.id) || ids.has(record.id)
      || typeof record.latex !== 'string' || !record.latex.trim() || record.latex.length > 2000
      || (record.caption !== undefined && (typeof record.caption !== 'string' || record.caption.length > 160))) return undefined
    ids.add(record.id); total += record.latex.length
    if (total > 6000) return undefined
    result.push({ id: record.id, latex: record.latex, ...(typeof record.caption === 'string' ? { caption: record.caption } : {}) })
  }
  return result
}
