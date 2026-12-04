/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

/** 一次导出（出件）留下的证据：批次编号、条数、交接集合都来自同一份快照。 */
export type BatchEvidence = {
  id: string
  module: string
  /** 单一批次编号；多批次或未筛出批次时为空串。 */
  batchId: string
  batchIds: string[]
  filters: Record<string, string>
  /** 本次出件实际写进 CSV 的记录 id（去重后）。 */
  itemIds: number[]
  exportedCount: number
  /** 出件时该批次下流转链条实物条数。 */
  itemCount: number
  declaredCount: number | null
  /** 声明条数与实物条数是否一致；不一致时证据照存，但禁止核销。 */
  consistent: boolean
  handoverStatuses: string[]
  handoverStatus: string
  /** 出件那一刻该批次下流转链条实物快照，之后打开证据只认这份快照。 */
  chainSnapshot: EntryRow[]
  /** 本次出件实际导出的记录快照（回网同步等模块就是它们自己那几行）。 */
  exportedRows: EntryRow[]
  /** 快照对应的流转链条修订号，并发更正后据此判断证据是否过期。 */
  chainRevision: number
  columns: string[]
  filename: string
  createdAt: number
  /** 文件是否已被经办领去核对（下载即视为领用）。 */
  claimed: boolean
  claimedAt: number | null
  released: boolean
  releasedAt: number | null
}

/** 经办在流转链条领用的原批范围，用来把清点列表与回网同步待办对齐。 */
export type BatchScope = {
  batchId: string
  /** 原批所属模块：流转链条看链条实物，回网同步看同步记录。 */
  moduleKey: string
  evidenceId: string | null
  rowIds: number[]
  baseline: EntryRow[]
  createdAt: number
}

export type ReceiptVerdict = '已完' | '待重核' | '缺失'

export type ReceiptItem = {
  rowId: number
  transferNo: string
  sampleNo: string
  handover: string
  status: string
  baselineStatus: string
  verdict: ReceiptVerdict
  changedFields: string[]
  canContinue: boolean
  reason: string
}

export type BatchReceipt = {
  batchId: string
  evidenceId: string | null
  createdAt: number
  items: ReceiptItem[]
  done: number
  recheck: number
  missing: number
  /** 清点列表是否覆盖了原批的全部实物。 */
  complete: boolean
  message: string
}
