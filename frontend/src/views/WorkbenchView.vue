<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" data-testid="filter-form" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
      <span v-if="scopeLabel" class="scope-label" data-testid="export-scope">{{ scopeLabel }}</span>
    </form>

    <div v-if="showBatchPanel" class="batch-panel" data-testid="batch-panel">
      <div class="batch-head">
        <strong>批次依据</strong>
        <span class="batch-hint">{{ batchHint }}</span>
        <button class="btn ghost" data-testid="confirm-batch" type="button" @click="confirmBatchOnPage">
          确认本批
        </button>
        <button class="btn ghost" data-testid="reopen-evidence" type="button" @click="reopenClaimed">
          打开已领用批
        </button>
      </div>
      <table v-if="receipt && receipt.items.length" class="data-table batch-table" data-testid="batch-receipt">
        <thead>
          <tr>
            <th>{{ meta.key === 'chain' ? '流转编号' : '批次' }}</th>
            <th>样品编号</th>
            <th>交接人员</th>
            <th>当前状态</th>
            <th>清点结论</th>
            <th>可否继续交接</th>
            <th>附注</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in receipt.items"
            :key="item.rowId"
            :data-testid="`receipt-${item.rowId}`"
            :data-verdict="item.verdict"
          >
            <td>{{ item.transferNo || item.rowId }}</td>
            <td>{{ item.sampleNo }}</td>
            <td>{{ item.handover }}</td>
            <td>{{ item.status }}</td>
            <td>{{ item.verdict }}</td>
            <td>{{ item.canContinue ? '可继续' : '不可继续' }}</td>
            <td>{{ item.reason }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="batch-empty">{{ batchHint }}</p>
      <footer class="batch-foot">
        <span v-if="receipt" data-testid="receipt-summary">
          已完 {{ receipt.done }} · 待重核 {{ receipt.recheck }} · 缺失 {{ receipt.missing }}
        </span>
        <button class="btn" data-testid="reconcile-batch" type="button" @click="reconcile">核销本批</button>
        <span v-if="batchMessage" class="batch-message" data-testid="batch-message">{{ batchMessage }}</span>
      </footer>
      <div v-if="receipt" class="batch-foot">
        <span class="batch-hint">回网同步待办（与清点列表同一原批）</span>
        <span
          v-for="item in receipt.items"
          :key="`todo-${item.rowId}`"
          class="legend-item"
          :data-testid="`todo-${item.rowId}`"
          :data-todo="item.verdict"
        >
          记录 {{ item.rowId }}：{{ item.verdict }}
        </span>
      </div>
    </div>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'chain'"
              class="link"
              type="button"
              :data-testid="`revise-${row.id}`"
              @click="openRevise(row)"
            >
              更正交接
            </button>
            <button
              v-if="meta.key === 'chain' && row.status === '待重核'"
              class="link"
              type="button"
              :data-testid="`recheck-${row.id}`"
              @click="recheck(row)"
            >
              重核确认
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="reviseRow" class="modal-backdrop" data-testid="revise-modal">
      <form class="modal" @submit.prevent="submitRevise">
        <h3>更正交接 · {{ reviseRow['流转编号'] }}</h3>
        <p class="batch-hint">保留原流转编号和样品编号，更正后的记录转入待重核，仍留在原批。</p>
        <label v-for="field in reviseFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="reviseValues[field]" :data-testid="`revise-${field}`" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="reviseRow = null">取消</button>
          <button class="btn primary" data-testid="submit-revise" type="submit">确认更正</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="error-message">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  activeBatchId,
  buildReceipt,
  claimBatch,
  confirmRecheck,
  createEntry,
  exportQuerySnapshot,
  markClaimed,
  moduleMeta,
  queryEntries,
  reconcileBatch,
  reopenEvidence,
  reviseHandover,
  runAction as applyAction,
} from '@/api/local-service'
import type { BatchReceipt, EntryRow } from '@/data/types'
import { findEvidence, findScope, latestEvidenceForBatch } from '@/data/batch-store'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
// 筛选框草稿：随便改，只有点查询才生效。
const filters = ref<Record<string, string>>({})
// 已查询快照：导出、范围和二次读取都只看它。
const appliedFilters = ref<Record<string, string>>({})
const snapshotRevision = ref(0)
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const receipt = ref<BatchReceipt | null>(null)
const batchMessage = ref('')
const reviseRow = ref<EntryRow | null>(null)
const reviseValues = ref<Record<string, string>>({})
const reviseFields = ['交接人员', '交接时间', '负责人', '附注']
const activeBatch = ref('')
const showBatchPanel = computed(() => Boolean(scopeBatchId.value) || Boolean(receipt.value))
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

const scopeBatchId = computed(() => {
  if (meta.key === 'sync') return appliedFilters.value['同步批次'] ?? ''
  if (meta.key === 'chain') return appliedFilters.value['流转编号'] ?? ''
  return ''
})
const scopeLabel = computed(() => {
  if (!activeBatch.value) return ''
  const scope = findScope(activeBatch.value)
  const evidence = scope ? findEvidence(scope.evidenceId) : undefined
  const claimed = evidence?.claimed ? '（已领用核对）' : ''
  return `当前出件批次：${activeBatch.value}${claimed}`
})
const batchHint = computed(() => {
  if (!activeBatch.value) return ''
  if (!receipt.value || !receipt.value.items.length) {
    return `原批「${activeBatch.value}」暂无已领用的出件清单，先按批次出件后再清点。`
  }
  return `原批「${activeBatch.value}」按经办确认的出件清单固定，清点与回网同步待办共用这份范围。`
})

function resetFilters() {
  filters.value = {}
  void reload()
}

async function reload() {
  errorMessage.value = ''
  try {
    const snapshot = queryEntries(meta.key, filters.value)
    appliedFilters.value = { ...snapshot.filters }
    snapshotRevision.value = snapshot.chainRevision
    rows.value = snapshot.items
    total.value = snapshot.total
    refreshReceipt()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

function refreshReceipt() {
  batchMessage.value = ''
  const preferred = meta.key === 'sync' || meta.key === 'chain' ? scopeBatchId.value : ''
  activeBatch.value = activeBatchId(preferred)
  const batchId = activeBatch.value
  const scope = batchId ? findScope(batchId) : undefined
  const evidence = scope ? findEvidence(scope.evidenceId) : undefined
  // 只有已有出件依据（证据或经办确认的批次范围）的批才显示清点/待办，避免拿当前数据冒充原批。
  const hasBasis = Boolean(scope?.rowIds.length || evidence?.chainSnapshot.length)
  receipt.value = hasBasis ? buildReceipt(batchId) : null
}

async function exportRows() {
  errorMessage.value = ''
  try {
    const snapshot = {
      moduleKey: meta.key,
      filters: appliedFilters.value,
      items: rows.value,
      total: total.value,
      chainRevision: snapshotRevision.value,
    }
    const result = exportQuerySnapshot(snapshot)
    if (result.evidence) markClaimed(result.evidence.id)
    downloadText(result.filename, result.content)
    errorMessage.value = ''
    batchMessage.value = result.message
    return result
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
    return null
  }
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function openRevise(row: EntryRow) {
  reviseRow.value = row
  reviseValues.value = Object.fromEntries(
    reviseFields.map((field) => [field, String(row[field] ?? '')]),
  )
}

async function submitRevise() {
  if (!reviseRow.value) return
  try {
    const result = reviseHandover(Number(reviseRow.value.id), reviseValues.value)
    if (!result.ok) throw new Error(result.message)
    reviseRow.value = null
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '更正失败'
  }
}

function reconcile() {
  batchMessage.value = ''
  if (!activeBatch.value) return
  const scope = findScope(activeBatch.value)
  const result = reconcileBatch(activeBatch.value, scope?.evidenceId)
  batchMessage.value = result.ok
    ? `${result.message}（已完 ${result.receipt?.done ?? 0}，待重核 ${result.receipt?.recheck ?? 0}）`
    : result.message
  receipt.value = result.receipt ?? receipt.value
}

function recheck(row: EntryRow) {
  const result = confirmRecheck(Number(row.id))
  batchMessage.value = result.message
  void reload()
}

/** 经办先确认页面上的一个批次：锁定出件清单，后续清点只按这份原批办理。 */
function confirmBatchOnPage() {
  batchMessage.value = ''
  const batchId = activeBatch.value || scopeBatchId.value
  if (!batchId) return
  let evidence = findEvidence(findScope(batchId)?.evidenceId ?? null)
  if (!evidence) {
    evidence = latestEvidenceForBatch(meta.key, batchId)
      ?? latestEvidenceForBatch('sync', batchId)
      ?? latestEvidenceForBatch('chain', batchId)
  }
  if (!evidence) {
    batchMessage.value = `批次「${batchId}」还没有出件清单，先按批次导出后再确认`
    return
  }
  const scope = claimBatch(evidence.id, true)
  batchMessage.value = scope
    ? `已确认原批「${scope.batchId || batchId}」，清点范围 ${scope.rowIds.length} 条`
    : '确认批次失败'
  refreshReceipt()
}

function reopenClaimed() {
  batchMessage.value = ''
  const batch = activeBatch.value || scopeBatchId.value
  const scope = findScope(batch)
  if (!scope?.evidenceId) {
    batchMessage.value = '还没有可打开的已领用批次'
    return
  }
  const reopened = reopenEvidence(scope.evidenceId)
  if (!reopened) {
    batchMessage.value = '没有找到已领用的出件证据'
    return
  }
  // 已领用文件只读它自己的快照，不换到别的批次。
  appliedFilters.value = { ...reopened.evidence.filters }
  filters.value = { ...reopened.evidence.filters }
  rows.value = reopened.items
  total.value = reopened.items.length
  activeBatch.value = reopened.evidence.batchId || batch
  batchMessage.value = `已打开原批 ${reopened.evidence.batchId || batch} 的出件快照（${reopened.items.length} 条）`
  refreshReceipt()
}

onMounted(reload)
</script>
