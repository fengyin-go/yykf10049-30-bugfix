import type { BatchEvidence } from '@/data/types'

// 出件证据与经办领用的原批范围都放 localStorage：两页共享，刷新后仍能辨认原批。
const EVIDENCE_KEY = 'field-sampler:batch-evidence'
const SCOPE_KEY = 'field-sampler:batch-scopes'

function readArray<T>(key: string): T[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function writeArray<T>(key: string, value: T[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(key, JSON.stringify(value))
}

export function allEvidence(): BatchEvidence[] {
  return readArray<BatchEvidence>(EVIDENCE_KEY)
}

export function saveEvidence(evidence: BatchEvidence): void {
  const next = allEvidence().filter((item) => item.id !== evidence.id)
  next.push(evidence)
  writeArray(EVIDENCE_KEY, next)
}

export function findEvidence(id: string | null): BatchEvidence | undefined {
  if (!id) return undefined
  return allEvidence().find((item) => item.id === id)
}

/** 同模块同批次的最近一次出件，用来在筛选框尚未查询时辨认当前原批。 */
export function latestEvidenceForBatch(module: string, batchId: string): BatchEvidence | undefined {
  return allEvidence()
    .filter((item) => item.module === module && item.batchId === batchId)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

export function allScopes(): Record<string, import('@/data/types').BatchScope> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SCOPE_KEY) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, import('@/data/types').BatchScope>) : {}
  } catch {
    return {}
  }
}

export function findScope(batchId: string): import('@/data/types').BatchScope | undefined {
  return allScopes()[batchId]
}

export function saveScope(scope: import('@/data/types').BatchScope): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  const next = { ...allScopes(), [scope.batchId]: scope }
  window.localStorage.setItem(SCOPE_KEY, JSON.stringify(next))
}

export function clearEvidenceAndScopes(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.removeItem(EVIDENCE_KEY)
  window.localStorage.removeItem(SCOPE_KEY)
}
