import {
  bytes,
  durationMs,
  failureHint,
  failureName,
  fileStatus,
  parseDate,
  parseTransferTopology,
  sourceName,
  stageName,
  time,
  timeShort,
} from '../format.js'

const TERMINAL_STAGES = new Set(['completed', 'cancelled', 'failed', 'expired', 'rejected', 'failure-report'])

function toMs(value) {
  return parseDate(value)?.getTime() ?? null
}

function buildSynthesizedEvents(file) {
  const list = []
  if (file.createdAt) {
    list.push({ transferId: file.id, source: 'backend', stage: 'offered', bytes: null, reason: null, at: file.createdAt })
  }
  if (file.acceptedAt) {
    list.push({ transferId: file.id, source: 'backend', stage: 'accepted', bytes: null, reason: null, at: file.acceptedAt })
  }
  if (file.finishedAt) {
    list.push({
      transferId: file.id,
      source: file.failureCode === 'ADMIN_CANCELLED' ? 'admin' : 'backend',
      stage: file.status,
      bytes: file.relayBytes ?? null,
      reason: file.failureCode ?? null,
      at: file.finishedAt,
    })
  }
  return list
}

function buildCollapsedTimeline(rows) {
  const output = []
  let i = 0
  while (i < rows.length) {
    const row = rows[i]
    if (row.stage !== 'transferring' || row.reason || row.isSlow) {
      output.push({ kind: 'event', ...row })
      i++
      continue
    }

    let j = i
    while (j < rows.length && rows[j].stage === 'transferring' && !rows[j].reason && !rows[j].isSlow) {
      j++
    }
    const run = rows.slice(i, j)
    if (run.length <= 4) {
      for (const item of run) output.push({ kind: 'event', ...item })
    } else {
      output.push({ kind: 'event', ...run[0] })
      output.push({ kind: 'event', ...run[1] })
      const middle = run.slice(2, -1)
      const firstHidden = middle[0]
      const lastHidden = middle[middle.length - 1]
      output.push({
        kind: 'collapsed',
        key: `collapsed-${firstHidden.at}-${middle.length}`,
        count: middle.length,
        fromBytes: firstHidden.bytes,
        toBytes: lastHidden.bytes,
        spanMs: (lastHidden.ms != null && firstHidden.ms != null) ? Math.max(0, lastHidden.ms - firstHidden.ms) : null,
      })
      output.push({ kind: 'event', ...run[run.length - 1] })
    }
    i = j
  }
  return output
}

function buildDiagnosis(file, metrics) {
  const { errorCode, lastStage, transferredBytes, waitStartMs, maxGapMs, transferMs } = metrics
  const size = file.fileSizeBytes || 0
  const pctText = size > 0 ? `${Math.min(100, Math.round((transferredBytes / size) * 100))}%` : null
  const progressNote = transferredBytes > 0
    ? `Đã qua ${bytes(transferredBytes)}${size > 0 ? ` / ${bytes(size)} (${pctText})` : ''}.`
    : 'Chưa truyền được byte dữ liệu nào.'

  if (file.status === 'completed') {
    if (waitStartMs != null && waitStartMs >= 30_000) {
      return {
        tone: 'warn',
        headline: `Hoàn tất nhưng khâu khởi tạo mất ${durationMs(waitStartMs)}`,
        detail: `Thời gian truyền dữ liệu thực tế chỉ mất ${durationMs(transferMs)}.`,
      }
    }
    return null
  }

  if (errorCode === 'ADMIN_CANCELLED') {
    const audit = file.cancelAudit
    const who = audit?.adminUsername ? `@${audit.adminUsername}` : 'Quản trị viên'
    const when = audit?.createdAt ? ` lúc ${time(audit.createdAt)}` : ''
    const parts = []
    if (audit?.reason) parts.push(`Lý do: ${audit.reason}`)
    if (lastStage) parts.push(`Dừng tại bước: ${stageName(lastStage)}.`)
    parts.push(progressNote)
    return {
      tone: 'error',
      headline: `${who} đã hủy phiên${when}`,
      detail: parts.join(' '),
    }
  }

  if (
    errorCode === 'RELAY_IDLE_TIMEOUT' ||
    (errorCode === 'RELAY_FAILED' && (maxGapMs >= 55_000 || (file.finishedAt && waitStartMs == null)))
  ) {
    const headline = errorCode === 'RELAY_IDLE_TIMEOUT'
      ? failureName('RELAY_IDLE_TIMEOUT')
      : 'Quá 60 giây không nhận thêm dữ liệu Relay (RELAY_FAILED)'
    const parts = [failureHint('RELAY_IDLE_TIMEOUT')]
    if (waitStartMs != null && waitStartMs >= 15_000) {
      parts.push(`Trước đó bị chờ ${durationMs(waitStartMs)} mới lên mảnh đầu tiên.`)
    }
    if (lastStage) parts.push(`Dừng tại bước: ${stageName(lastStage)}.`)
    parts.push(progressNote)
    return {
      tone: 'error',
      headline,
      detail: parts.join(' '),
    }
  }

  if (file.status === 'failed' || file.status === 'cancelled' || file.status === 'expired' || file.status === 'rejected') {
    const code = errorCode || 'UNKNOWN'
    const parts = [failureHint(code)]
    if (waitStartMs != null && waitStartMs >= 15_000) {
      parts.push(`Chờ mở luồng mất ${durationMs(waitStartMs)}.`)
    }
    if (lastStage) parts.push(`Dừng tại bước: ${stageName(lastStage)}.`)
    parts.push(progressNote)
    return {
      tone: 'error',
      headline: failureName(code),
      detail: parts.join(' '),
    }
  }

  if (waitStartMs != null && waitStartMs >= 20_000 && transferredBytes === 0) {
    return {
      tone: 'warn',
      headline: `Đã chấp nhận ${durationMs(waitStartMs)} nhưng chưa thấy byte dữ liệu nào`,
      detail: 'Nếu vẫn đứng ở 0 B thêm, phiên có thể gặp nghẽn P2P/TURN hoặc trình duyệt chưa bắt đầu đẩy dữ liệu.',
    }
  }

  return null
}

export function analyzeTransfer(file, events = []) {
  const matched = events.filter(item => item.transferId === file.id)
  const rawRows = matched.length > 0 ? matched : buildSynthesizedEvents(file)

  const sorted = [...rawRows].sort((a, b) => (toMs(a.at) ?? 0) - (toMs(b.at) ?? 0))
  let prevMs = null
  const rows = sorted.map((item, idx) => {
    const ms = toMs(item.at)
    const deltaMs = prevMs != null && ms != null ? Math.max(0, ms - prevMs) : null
    if (ms != null) prevMs = ms
    const isStall = deltaMs != null && deltaMs >= 55_000
    const isSlow = deltaMs != null && deltaMs >= 15_000 && !isStall
    return {
      ...item,
      key: `${item.at}-${idx}`,
      ms,
      deltaMs,
      isSlow,
      isStall,
    }
  })

  const createdMs = toMs(file.createdAt)
  const acceptedMs = toMs(file.acceptedAt)
  const finishedMs = toMs(file.finishedAt)
  const nowMs = Date.now()
  const endMs = finishedMs ?? nowMs

  const waitAcceptMs = createdMs != null && acceptedMs != null ? Math.max(0, acceptedMs - createdMs) : null
  const firstTransferRow = rows.find(row => row.stage === 'transferring')
  const waitStartMs = acceptedMs != null && firstTransferRow?.ms != null
    ? Math.max(0, firstTransferRow.ms - acceptedMs)
    : (acceptedMs != null && file.status !== 'completed' && rows.every(row => row.stage !== 'transferring') && finishedMs != null
        ? Math.max(0, finishedMs - acceptedMs)
        : null)

  const totalMs = createdMs != null ? Math.max(0, endMs - createdMs) : null
  const transferStartMs = firstTransferRow?.ms ?? acceptedMs
  const transferMs = transferStartMs != null ? Math.max(0, endMs - transferStartMs) : null

  let maxEventBytes = 0
  for (const row of rows) {
    if (row.bytes != null && row.bytes > maxEventBytes) maxEventBytes = row.bytes
  }
  const transferredBytes = file.status === 'completed'
    ? (file.fileSizeBytes ?? maxEventBytes)
    : Math.max(file.relayBytes ?? 0, maxEventBytes)

  const progressPct = file.fileSizeBytes > 0
    ? Math.min(100, Math.round((transferredBytes / file.fileSizeBytes) * 100))
    : (file.status === 'completed' ? 100 : 0)

  const avgSpeedBps = transferredBytes > 0 && transferMs != null && transferMs >= 500
    ? transferredBytes / (transferMs / 1000)
    : null

  let maxGapMs = 0
  for (const row of rows) {
    if (row.deltaMs != null && row.deltaMs > maxGapMs) maxGapMs = row.deltaMs
  }

  let lastStage = null
  for (let idx = rows.length - 1; idx >= 0; idx--) {
    const st = rows[idx].stage
    if (!TERMINAL_STAGES.has(st)) {
      lastStage = st
      break
    }
  }
  if (!lastStage && file.acceptedAt) lastStage = 'accepted'

  const lastReasonRow = [...rows].reverse().find(r => r.reason)
  const errorCode = file.failureCode || lastReasonRow?.reason || null

  const diagnosis = buildDiagnosis(file, {
    errorCode,
    lastStage,
    transferredBytes,
    waitStartMs,
    maxGapMs,
    transferMs,
  })

  return {
    rows,
    collapsedRows: buildCollapsedTimeline(rows),
    synthesized: matched.length === 0,
    waitAcceptMs,
    waitStartMs,
    totalMs,
    transferMs,
    transferredBytes,
    progressPct,
    avgSpeedBps,
    lastStage,
    errorCode,
    diagnosis,
  }
}

export function formatPlainLog(file, analysis) {
  const topology = parseTransferTopology(file, analysis.rows)
  const lines = [
    `Phiên #${file.id} - ${file.fileName || 'Không tên'} (${bytes(file.fileSizeBytes)})`,
    `Gửi -> Nhận: @${file.senderUsername || file.senderId} -> @${file.receiverUsername || file.receiverId}`,
    `Phương thức: ${topology.methodLabel}${topology.modeLabel ? ` - ${topology.modeLabel}` : ''}${topology.connections != null ? ` (${topology.summaryLine})` : ''}`,
    `Trạng thái: ${fileStatus(file.status)}${analysis.errorCode ? ` - ${failureName(analysis.errorCode)} [${analysis.errorCode}]` : ''}`,
  ]
  if (analysis.diagnosis) {
    lines.push(`Kết luận: ${analysis.diagnosis.headline}. ${analysis.diagnosis.detail}`)
  }
  lines.push(
    `Tiến độ: ${bytes(analysis.transferredBytes)} / ${bytes(file.fileSizeBytes)} (${analysis.progressPct}%)` +
    (analysis.avgSpeedBps ? ` - Tốc độ TB: ${bytes(analysis.avgSpeedBps)}/s` : '')
  )
  lines.push(
    `Thời gian: Tạo ${time(file.createdAt)} | Chấp nhận ${time(file.acceptedAt)} | Kết thúc ${time(file.finishedAt)}`
  )
  if (file.cancelAudit) {
    lines.push(
      `Quản trị hủy: @${file.cancelAudit.adminUsername} lúc ${time(file.cancelAudit.createdAt)} - ${file.cancelAudit.reason}`
    )
  }
  lines.push('', 'Diễn biến chi tiết:')
  for (const row of analysis.rows) {
    const delta = row.deltaMs != null ? `+${durationMs(row.deltaMs)}` : '0s'
    const b = row.bytes != null && row.bytes > 0 ? ` - ${bytes(row.bytes)}` : ''
    const r = row.reason ? ` [${failureName(row.reason)}]` : ''
    lines.push(`- ${timeShort(row.at)} (${delta}) [${sourceName(row.source)}] ${stageName(row.stage)}${b}${r}`)
  }
  return lines.join('\n')
}
