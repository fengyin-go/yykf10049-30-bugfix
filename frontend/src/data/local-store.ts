import { bumpChainRevision, getChainRevision } from './chain-revision'
import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-sampler:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (!hasStorage()) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null
let cachedRaw: string | null = null

// 多个页面同时打开时，别拿旧缓存覆盖另一页刚落盘的交接更正。
function freshStorage(): Record<string, EntryRow[]> {
  if (!hasStorage()) {
    cache = readStorage()
    return cache
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (raw === null) {
    cache = readStorage()
    cachedRaw = window.localStorage.getItem(STORAGE_KEY)
    return cache
  }
  if (raw !== cachedRaw || cache === null) {
    try {
      const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
      cache = { ...clone(SEED_ROWS), ...parsed }
      cachedRaw = raw
    } catch {
      cache = readStorage()
      cachedRaw = window.localStorage.getItem(STORAGE_KEY)
    }
  }
  return cache
}

export function allRows(): Record<string, EntryRow[]> {
  return freshStorage()
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (hasStorage()) {
    cachedRaw = JSON.stringify(next)
    window.localStorage.setItem(STORAGE_KEY, cachedRaw)
  }
  if (key === 'chain') {
    bumpChainRevision()
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

export function chainRevision(): number {
  return getChainRevision()
}
