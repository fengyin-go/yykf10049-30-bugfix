// 批次编号：出件时把「同步批次」当批次键，流转链条用「流转编号」对齐同一份原批。
export function normalizeFilters(filters: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filters)
      .map(([field, value]) => [field, String(value ?? '').trim()])
      .filter(([, value]) => value !== ''),
  )
}

export function batchKey(field: string): string {
  return field === '同步批次' ? '同步批次' : field === '流转编号' ? '流转编号' : ''
}
