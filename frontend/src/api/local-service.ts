import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, chainRevision, listRows, resetRows, saveRows } from '@/data/local-store'
import {
  allEvidence,
  findEvidence,
  findScope,
  latestEvidenceForBatch,
  saveEvidence,
  saveScope,
} from '@/data/batch-store'
import type {
  ActionResult,
  BatchEvidence,
  BatchReceipt,
  BatchScope,
  EntryRow,
  ModuleMeta,
  OverviewResult,
  PageResult,
} from '@/data/types'
import { normalizeFilters } from '@/domain/batch'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

// 更正交接时可改、且需要参与「是否变动」判断的字段。
const CHAIN_FIELDS = ['流转编号', '样品编号', '交接人员', '交接时间', '负责人', '附注']
const CHAIN_EDITABLE = ['交接人员', '交接时间', '负责人', '附注']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(normalizeFilters(filters))
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value)),
  )
}

/**
 * 已执行查询的快照：表格、总条数和后续导出都只认这份。
 * 筛选框里改过但没点查询的草稿值不参与，除非经办正式再查一次。
 */
export type QuerySnapshot = {
  moduleKey: string
  filters: Record<string, string>
  items: EntryRow[]
  total: number
  /** 查询时的链条修订号；导出时若已变动，说明另一页更正过交接。 */
  chainRevision: number
}

export function queryEntries(key: string, filters: Record<string, string> = {}): QuerySnapshot {
  const applied = normalizeFilters(filters)
  const matched = filterRows(listRows(key), applied)
  return {
    moduleKey: key,
    filters: applied,
    items: matched.map((row) => ({ ...row })),
    total: matched.length,
    chainRevision: chainRevision(),
  }
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const snapshot = queryEntries(key, filters)
  return { items: snapshot.items, total: snapshot.total, page: 1, size: snapshot.total }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

/** 更正交接：保留原流转编号与样品编号，改过的记录转入待重核，仍留在同一原批。 */
export function reviseHandover(
  id: number,
  changes: Record<string, string>,
): { ok: boolean; message: string; row?: EntryRow } {
  const rows = listRows('chain')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的流转记录` }
  }
  const patch = Object.fromEntries(
    CHAIN_EDITABLE
      .filter((field) => changes[field] !== undefined && String(changes[field]).trim() !== '')
      .map((field) => [field, String(changes[field]).trim()]),
  )
  if (!Object.keys(patch).length) {
    return { ok: false, message: '没有可更正的交接字段' }
  }
  const updated: EntryRow = {
    ...rows[index],
    ...patch,
    status: '待重核',
    pending: true,
    abnormal: true,
    复核标记: '待重核',
  }
  rows[index] = updated
  saveRows('chain', [...rows])
  return { ok: true, message: `交接已更正，记录 ${id} 转入待重核`, row: updated }
}

/** 重核确认：更正过的交接经核对无误后才回到已完，可继续到下次交接。 */
export function confirmRecheck(id: number): ActionResult {
  const rows = listRows('chain')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的流转记录` }
  }
  if (rows[index].status !== '待重核') {
    return { ok: false, message: `记录 ${id} 不在待重核状态` }
  }
  rows[index] = {
    ...rows[index],
    status: '已确认',
    pending: false,
    abnormal: false,
    复核标记: '已重核',
  }
  saveRows('chain', [...rows])
  return { ok: true, message: `记录 ${id} 已重核，可继续到下次交接` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

/** 导出列沿用历史布局（id + 字段 + status），老模板还能直接读。 */
function exportColumns(meta: ModuleMeta): string[] {
  return ['id', ...meta.fields, 'status']
}

function cellValue(row: EntryRow, column: string): unknown {
  if (column === 'status' || column === '当前状态') return row.status
  return row[column]
}

export type ExportResult = {
  filename: string
  content: string
  evidence: BatchEvidence
  message: string
  reused: boolean
}

export class ExportBlocked extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExportBlocked'
  }
}

/** 只导出已经执行过查询的那份快照；筛选框草稿永远不参与。 */
export function exportQuerySnapshot(snapshot: QuerySnapshot): ExportResult {
  const batchId = batchIdOf(snapshot.moduleKey, snapshot.filters, snapshot.items)
  const claimed = claimedEvidenceFor(snapshot.moduleKey, batchId)

  // 已被领去核对的原批：重新打开/再次出件都用它冻结的快照，既不换批次，也不受后续更正影响。
  if (claimed) {
    const items = claimed.module === 'chain'
      ? claimed.chainSnapshot.filter((row) => claimed.itemIds.includes(Number(row.id)))
      : claimed.exportedRows.length
        ? claimed.exportedRows.map((row) => ({ ...row }))
        : snapshot.items
    return makeExport(snapshot.moduleKey, claimed.filters, items, claimed, claimed)
  }

  // 首次出件前，链条查询之后若另一页更正过交接：快照已过期，宁可不发件。
  if (snapshot.moduleKey === 'chain' && snapshot.chainRevision !== chainRevision()) {
    throw new ExportBlocked('交接更正与导出并发，批次依据已变化，请重新查询后再出件')
  }

  const result = makeExport(snapshot.moduleKey, snapshot.filters, snapshot.items)
  // 下载即视为经办领去核对，原批范围就此固定下来。
  claimBatch(result.evidence.id, true)
  return result
}

export function exportQuery(key: string, filters: Record<string, string> = {}): ExportResult {
  return exportQuerySnapshot(queryEntries(key, filters))
}

function makeExport(
  key: string,
  filters: Record<string, string>,
  items: EntryRow[],
  reuse?: BatchEvidence,
  prior?: BatchEvidence,
): ExportResult {
  const meta = moduleMeta(key)
  const columns = exportColumns(meta)
  const lines = [columns.map(csvCell).join(',')]
  for (const row of items) {
    lines.push(columns.map((column) => csvCell(cellValue(row, column))).join(','))
  }
  const filename = `${meta.key}.csv`

  const batchIds = batchIdsOf(key, filters, items)
  const batchId = batchIds.length === 1
    ? batchIds[0]
    : (filters['同步批次'] ?? filters['流转编号'] ?? '').trim()

  // 单一批次必须能自我印证：声明条数、实物条数与交接状态都来自同一个快照。
  const chainRows = key === 'chain' ? items : stableChainRows()
  const itemCount = key === 'chain' ? items.length : relatedChainRows(batchId, chainRows).length
  const declaredCount = readDeclaredCount(items)
  const handoverStatuses = uniqueStatuses(
    key === 'chain' ? items : relatedChainRows(batchId, chainRows),
  )
  // 借用同原批另一模块的证据时，条数一致性沿用原证据，不重新按本模块清点。
  const consistent = prior
    ? prior.consistent
    : declaredCount === null || declaredCount === itemCount

  if (batchId) {
    const scope = findScope(batchId)
    const claimed = claimedEvidenceFor(key, batchId)
    if (claimed && !prior && claimed.exportedCount !== items.length) {
      throw new ExportBlocked(
        `批次「${batchId}」已被领去核对，出件应为 ${claimed.exportedCount} 条，实际 ${items.length} 条，已阻止出件`,
      )
    }
    const repeated = findEvidence(reuse?.id ?? null)
    if (scope && !repeated && !prior && items.filter((row) => scope.rowIds.includes(Number(row.id))).length !== scope.rowIds.length) {
      throw new ExportBlocked(
        `批次「${batchId}」条数与领用清单不一致：应 ${scope.rowIds.length} 条，实际 ${items.length} 条，已阻止出件`,
      )
    }
  }

  const evidence = reuse
    ? { ...reuse, filters: { ...filters }, columns, filename, consistent }
    : {
      id: `EV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      module: key,
      batchId,
      batchIds,
      filters: { ...filters },
      itemIds: items.map((row) => Number(row.id)),
      exportedCount: items.length,
      itemCount,
      declaredCount,
      consistent,
      handoverStatuses,
      handoverStatus: aggregateStatus(handoverStatuses),
      chainSnapshot: (key === 'chain' ? items : relatedChainRows(batchId, chainRows)).map((row) => ({ ...row })),
      exportedRows: items.map((row) => ({ ...row })),
      chainRevision: chainRevision(),
      columns,
      filename,
      createdAt: Date.now(),
      claimed: false,
      claimedAt: null,
      released: false,
      releasedAt: null,
    }
  saveEvidence(evidence)
  return {
    filename,
    content: `﻿${lines.join('\n')}`,
    evidence,
    message: consistent
      ? `已导出 ${items.length} 条${meta.name}记录`
      : `已导出 ${items.length} 条${meta.name}记录，但批次条数与实物对不上，已标记为不可核销`,
    reused: Boolean(reuse),
  }
}

function relatedChainRows(batchId: string, rows: EntryRow[]): EntryRow[] {
  if (!batchId) return []
  // 只认同批次编号的链条实物：同步批次号与链条「流转编号」同名才算同一原批，
  // 不靠记录 id 巧合对齐，避免把别的批次算进来。
  return rows.filter((row) => String(row['流转编号'] ?? '').trim() === batchId)
}

function batchIdOf(key: string, filters: Record<string, string>, items: EntryRow[]): string {
  const ids = batchIdsOf(key, filters, items)
  return ids.length === 1 ? ids[0] : ''
}

function batchIdsOf(key: string, filters: Record<string, string>, items: EntryRow[]): string[] {
  if (key === 'sync') {
    const selected = filters['同步批次']?.trim()
    if (selected) return [selected]
    return [...new Set(items.map((row) => String(row['同步批次'] ?? '').trim()).filter(Boolean))]
  }
  if (key === 'chain') {
    const selected = filters['流转编号']?.trim()
    if (selected) return [selected]
    return [...new Set(items.map((row) => String(row['流转编号'] ?? '').trim()).filter(Boolean))]
  }
  return []
}

/** 读链条数据前后核对修订号，避免读到一半被另一页改写。 */
function stableChainRows(): EntryRow[] {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = chainRevision()
    const rows = listRows('chain').map((row) => ({ ...row }))
    if (chainRevision() === before) return rows
  }
  throw new ExportBlocked('交接更正与导出并发，批次依据不稳定，请重查后再出件')
}

function readDeclaredCount(items: EntryRow[]): number | null {
  for (const row of items) {
    const value = String(row['同步条数'] ?? '').trim()
    if (value === '') continue
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function uniqueStatuses(rows: EntryRow[]): string[] {
  return [...new Set(rows.map((row) => String(row.status ?? '')).filter(Boolean))]
}

function aggregateStatus(statuses: string[]): string {
  if (!statuses.length) return '无'
  return statuses.join('/')
}

/** 找同模块同批次、已被领去核对且尚未释放的出件证据。 */
function claimedEvidenceFor(moduleKey: string, batchId: string): BatchEvidence | undefined {
  if (!batchId) return undefined
  return allEvidence()
    .filter((item) => item.module === moduleKey && item.batchId === batchId && item.claimed && !item.released)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

/** 最近一次已领用、尚在核对中的出件证据（跨模块；流转链条用它对齐原批）。 */
export function activeClaimedEvidence(): BatchEvidence | undefined {
  return allEvidence()
    .filter((item) => item.claimed && !item.released)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

/** 最近一次领用中的流转链条原批；同步清单本身不能作为清点依据。 */
function activeChainedEvidence(): BatchEvidence | undefined {
  return allEvidence()
    .filter((item) => item.module === 'chain' && item.claimed && !item.released)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

/** 经办确认页面上的批次：冻结清单范围，后续清点与回网同步待办只认它。 */
export function claimBatch(evidenceId: string, markClaimed = true): BatchScope | null {
  const evidence = findEvidence(evidenceId)
  if (!evidence) return null
  const batchId = evidence.batchId || evidence.batchIds[0] || ''
  // 原批实物以流转链条为准：出件证据里的链条快照就是这次清点的范围，
  // 不能拿当前链条数据当基准，否则事后更正会被当成「没变」。
  const chainBaseline = evidence.chainSnapshot.length
    ? evidence.chainSnapshot.map((row) => ({ ...row }))
    : listRows('chain')
      .filter((row) => String(row['流转编号'] ?? '').trim() === batchId)
      .map((row) => ({ ...row }))
  const baseline = evidence.module === 'chain'
    ? evidence.chainSnapshot.map((row) => ({ ...row }))
    : chainBaseline.length
      ? chainBaseline
      : evidence.exportedRows.map((row) => ({ ...row }))
  const scope: BatchScope = {
    batchId,
    moduleKey: evidence.module === 'chain' ? 'chain' : 'sync',
    evidenceId,
    rowIds: baseline.map((row) => Number(row.id)),
    baseline,
    createdAt: Date.now(),
  }
  if (markClaimed && !evidence.claimed) {
    evidence.claimed = true
    evidence.claimedAt = Date.now()
    saveEvidence(evidence)
  }
  saveScope(scope)
  return scope
}

/** 下载即视为经办领去核对，证据里继续保留原批的批次编号、条数和交接状态。 */
export function markClaimed(evidenceId: string): BatchEvidence | undefined {
  const evidence = findEvidence(evidenceId)
  if (!evidence) return undefined
  if (!evidence.claimed) {
    evidence.claimed = true
    evidence.claimedAt = Date.now()
    saveEvidence(evidence)
  }
  claimBatch(evidenceId, false)
  return evidence
}

/** 打开已领用文件时只认它自己的快照，不悄悄换成另一个批次。 */
export function reopenEvidence(id: string): { evidence: BatchEvidence; items: EntryRow[] } | null {
  const evidence = findEvidence(id)
  if (!evidence) return null
  const ids = new Set(evidence.itemIds)
  return {
    evidence,
    items: (evidence.exportedRows.length
      ? evidence.exportedRows
      : evidence.chainSnapshot.filter((row) => ids.has(Number(row.id)))
    ).map((row) => ({ ...row })),
  }
}

/** 清点回执：没变的算已完、可继续交接；更正过的留在同一原批待重核。 */
export function buildReceipt(batchId: string, evidenceId?: string | null): BatchReceipt {
  const resolved = resolveBatchRef(batchId, evidenceId)
  // 清点只针对流转链条实物；同步清单本身不是清点对象。
  const baseline = resolved.moduleKey === 'chain' ? resolved.baseline : []
  const current = listRows('chain')
  const items = baseline.map((before) => {
    const now = current.find((row) => Number(row.id) === Number(before.id))
    const changedFields = now
      ? CHAIN_FIELDS.filter((field) => String(before[field] ?? '') !== String(now[field] ?? ''))
      : []
    const rechecked = String(now?.['复核标记'] ?? '') === '已重核'
    const verdict = !now
      ? '缺失'
      : (rechecked
        ? '已完'
        : (changedFields.length > 0 || now.status === '待重核' ? '待重核' : '已完'))
    return {
      rowId: Number(before.id),
      transferNo: String((now ?? before)['流转编号'] ?? ''),
      sampleNo: String((now ?? before)['样品编号'] ?? ''),
      handover: String((now ?? before)['交接人员'] ?? ''),
      status: String(now?.status ?? '缺失'),
      baselineStatus: String(before.status ?? '缺失'),
      verdict,
      changedFields,
      canContinue: verdict === '已完',
      reason: verdict === '已完'
        ? (rechecked ? '更正已重核通过，可继续到下次交接' : '清点实物未发生变化，可继续到下次交接')
        : verdict === '待重核'
          ? `交接已更正（${changedFields.join('、') || '状态'}），留在原批待重核`
          : '当前批次中已找不到该实物',
    } as BatchReceipt['items'][number]
  })
  const done = items.filter((item) => item.verdict === '已完').length
  const recheck = items.filter((item) => item.verdict === '待重核').length
  const missing = items.filter((item) => item.verdict === '缺失').length
  const complete = items.length > 0 && missing === 0
  return {
    batchId: resolved.batchId,
    evidenceId: resolved.evidence?.id ?? evidenceId ?? findScope(batchId)?.evidenceId ?? null,
    createdAt: Date.now(),
    items,
    done,
    recheck,
    missing,
    complete,
    message: complete
      ? `清点完成：已完 ${done}，待重核 ${recheck}`
      : items.length
        ? `清点列表与原批不一致：缺失 ${missing} 项`
        : '该批次在流转链条中没有可清点的实物',
  }
}

type ResolvedBatch = {
  batchId: string
  moduleKey: string
  evidence?: BatchEvidence
  scope?: BatchScope
  baseline: EntryRow[]
}

/**
 * 原批解析：指定批次优先；没指定（或该批次没有链条依据）时退回经办最近领用的链条原批。
 * 清点只认流转链条实物，同步批次号与链条「流转编号」相同的视为同一原批。
 */
function resolveBatchRef(preferred?: string | null, evidenceId?: string | null): ResolvedBatch {
  const key = (preferred ?? '').trim()
  const scope = key ? findScope(key) : undefined
  const evidence = findEvidence(evidenceId ?? null) ?? (scope ? findEvidence(scope.evidenceId) : undefined)

  if (scope?.moduleKey === 'chain' && scope.baseline.length) {
    return { batchId: key || evidence?.batchId || '', moduleKey: 'chain', evidence, scope, baseline: scope.baseline.map((row) => ({ ...row })) }
  }
  if (evidence?.module === 'chain' && evidence.chainSnapshot.length) {
    return { batchId: key || evidence.batchId || '', moduleKey: 'chain', evidence, scope, baseline: evidence.chainSnapshot.map((row) => ({ ...row })) }
  }
  // 回网同步原批：用同步批次号去链上找同编号的实物。
  if (key) {
    const chainRows = listRows('chain')
      .filter((row) => String(row['流转编号'] ?? '').trim() === key)
      .map((row) => ({ ...row }))
    if (chainRows.length) {
      return { batchId: key, moduleKey: 'chain', evidence, scope, baseline: chainRows }
    }
  }
  // 经办最近领用且尚未释放的链条原批：只在没有指定批次时兜底，
  // 指定了批次却对不上链条实物时绝不悄悄换批。
  const active = key ? undefined : activeChainedEvidence()
  if (active) {
    const activeScope = findScope(active.batchId)
    const usable = activeScope?.moduleKey === 'chain' && activeScope.baseline.length
    if (usable || active.chainSnapshot.length) {
      return {
        batchId: active.batchId,
        moduleKey: 'chain',
        evidence: active,
        scope: activeScope,
        baseline: (usable ? activeScope!.baseline : active.chainSnapshot).map((row) => ({ ...row })),
      }
    }
  }
  return {
    batchId: key,
    moduleKey: scope?.moduleKey ?? evidence?.module ?? '',
    scope,
    evidence,
    baseline: scope?.baseline.length ? scope.baseline.map((row) => ({ ...row })) : [],
  }
}

/** 当前经办领用中的原批，供页面在对齐清点/待办时显示批次。 */
export function activeBatchId(preferred?: string | null): string {
  return resolveBatchRef(preferred).batchId
}

/** 回网同步待办与流转链条清点列表共用同一份原批依据，两处结论才对得上。 */
export function syncTodos(batchId: string, evidenceId?: string | null) {
  return buildReceipt(batchId, evidenceId).items.map((item) => ({
    ...item,
    todo: item.verdict,
    source: `原批 ${batchId || '未命名'}`,
  }))
}

/**
 * 核销：批次编号、条数、交接集合与清点覆盖范围必须一致。
 * 更正过的笔必须先重核，未重核前不核销。
 */
export function reconcileBatch(
  batchId?: string | null,
  evidenceId?: string | null,
): { ok: boolean; message: string; receipt?: BatchReceipt } {
  const resolved = resolveBatchRef(batchId, evidenceId)
  const receipt = buildReceipt(resolved.batchId, resolved.evidence?.id ?? evidenceId)
  const scope = resolved.scope
  const evidence = resolved.evidence
  const expectedCount = scope?.rowIds.length ?? evidence?.chainSnapshot.length ?? resolved.baseline.length

  if (!scope && !evidence) {
    return { ok: false, message: `批次「${resolved.batchId || '未命名'}」没有已领用的出件依据，不能核销`, receipt }
  }
  const activeEvidence = evidence ?? findEvidence(findScope(resolved.batchId)?.evidenceId ?? null)
  if (activeEvidence && !activeEvidence.consistent) {
    return {
      ok: false,
      message: `批次「${resolved.batchId || '未命名'}」出件时条数就与声明对不上（声明 ${activeEvidence.declaredCount} 条，实物 ${activeEvidence.itemCount} 条），不能核销`,
      receipt,
    }
  }
  if (resolved.moduleKey !== 'chain') {
    return {
      ok: false,
      message: `批次「${resolved.batchId || '未命名'}」在流转链条中没有对应实物，不能核销`,
      receipt,
    }
  }
  if (evidence && evidence.batchId && resolved.batchId && evidence.batchId !== resolved.batchId) {
    return {
      ok: false,
      message: `批次编号对不上：证据为「${evidence.batchId}」，本次为「${resolved.batchId}」`,
      receipt,
    }
  }
  if (!expectedCount || receipt.items.length !== expectedCount) {
    return {
      ok: false,
      message: `批次条数对不上：依据 ${expectedCount} 条，清点 ${receipt.items.length} 条`,
      receipt,
    }
  }
  const ids = receipt.items.map((item) => item.rowId)
  if (new Set(ids).size !== expectedCount) {
    return {
      ok: false,
      message: `批次存在重复实物：应有 ${expectedCount} 条，去重后 ${new Set(ids).size} 条`,
      receipt,
    }
  }
  // 出件后备查时原批多出了实物，条数同样对不上。
  const extraIds = currentBatchRowIds(resolved.batchId).filter((id) => !ids.includes(id))
  if (extraIds.length) {
    return {
      ok: false,
      message: `批次条数对不上：原批多出 ${extraIds.length} 条实物（记录 ${extraIds.join('、')}）`,
      receipt,
    }
  }
  if (receipt.missing) {
    return { ok: false, message: `清点列表缺失 ${receipt.missing} 项，不能核销`, receipt }
  }
  // 未经更正却擅自改了状态，说明交接集合与出件时不一致。
  const drifted = receipt.items.filter((item) =>
    item.verdict !== '待重核'
    && item.changedFields.length === 0
    && item.status !== item.baselineStatus,
  )
  if (drifted.length) {
    return {
      ok: false,
      message: `交接状态对不上：记录 ${drifted.map((item) => item.rowId).join('、')} 已偏离出件状态`,
      receipt,
    }
  }
  if (receipt.recheck) {
    return {
      ok: false,
      message: `存在待重核 ${receipt.recheck} 项，需重核后才能核销`,
      receipt,
    }
  }
  return {
    ok: true, message: '批次编号、条数与交接状态一致，可以核销', receipt,
  }
}

function currentBatchRowIds(batchId: string): number[] {
  if (!batchId) return []
  return listRows('chain')
    .filter((row) => String(row['流转编号'] ?? '').trim() === batchId)
    .map((row) => Number(row.id))
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
