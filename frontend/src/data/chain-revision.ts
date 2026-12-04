// 流转链条的修订号：每次链条数据落盘就 +1，用来判断两页之间是否发生过交接更正。
const REVISION_KEY = 'field-sampler:chain-revision'

export function getChainRevision(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0
  const raw = window.localStorage.getItem(REVISION_KEY)
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function bumpChainRevision(): number {
  const next = getChainRevision() + 1
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(REVISION_KEY, String(next))
  }
  return next
}
