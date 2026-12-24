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

const switchReasons = {
  HANDSHAKE_TIMEOUT: 'Hết thời gian chờ mở kênh dữ liệu WebRTC',
  PROGRESS_TIMEOUT: 'Kênh đã mở nhưng quá thời gian chờ tiến độ',
  ICE_FAILED: 'ICE báo kết nối giữa hai máy thất bại',
  PEER_FAILED: 'Trình duyệt báo kết nối WebRTC thất bại',
  CHANNEL_ERROR: 'Kênh dữ liệu WebRTC báo lỗi',
  CHANNEL_CLOSED: 'Kênh dữ liệu đóng trước khi xác nhận xong',
  CHANNEL_LIMIT: 'Trình duyệt hỗ trợ ít kênh hơn yêu cầu',
  FRAME_LIMIT: 'Kích thước khung vượt khả năng của kênh',
  INIT_FAILED: 'Không khởi tạo được phiên WebRTC',
  OFFER_FAILED: 'Không tạo hoặc gửi được SDP Offer',
  ANSWER_FAILED: 'Không tạo hoặc gửi được SDP Answer',
  REMOTE_SDP_FAILED: 'Không áp dụng được SDP của máy bên kia',
  SIGNAL_FAILED: 'Không xử lý được tín hiệu thiết lập kết nối',
  READY_FAILED: 'Không xác nhận được trạng thái sẵn sàng nhận tệp',
  SEND_FAILED: 'Gửi dữ liệu qua WebRTC bị gián đoạn',
  TURN_DISABLED: 'Đường truyền đi qua TURN trong khi tùy chọn này đang tắt',
}

function candidateCounts(counts) {
  return ['host', 'srflx', 'prflx', 'relay'].filter(type => counts?.[type])
    .map(type => `${counts[type]} ${type}`).join(', ') || '0'
}

function summarizeFallback(rtc) {
  const reason = switchReasons[rtc?.trigger] || 'Phiên này chưa ghi nhận lý do chuyển đường truyền'
  if (rtc?.trigger !== 'HANDSHAKE_TIMEOUT' || !rtc.connections?.length) return reason + '.'
  const rows = rtc.connections
  const elapsed = durationMs(rtc.elapsedMs)
  const prefix = `Sau ${elapsed}, `
  if (rows.every(c => !c.remoteSdp)) return prefix + 'trình duyệt vẫn chưa đặt được SDP của máy bên kia.'
  if (rows.every(c => c.ice === 'checking')) return prefix + 'ICE vẫn đang kiểm tra đường truyền giữa hai máy.'
  if (rows.every(c => c.ice === 'new')) return prefix + 'ICE vẫn ở trạng thái ban đầu, chưa chọn được đường truyền.'
  if (rows.every(c => ['connected', 'completed'].includes(c.ice)))
    return prefix + 'ICE đã kết nối nhưng kênh dữ liệu WebRTC chưa mở.'
  return reason + '.'
}

export function rtcLogLines(rtc) {
  if (!rtc) return []
  const lines = []
  if (rtc.trigger) lines.push(`${switchReasons[rtc.trigger] || 'Chưa rõ nguyên nhân'} (${rtc.trigger})`)
  if (!rtc.connectionCount) return lines
  lines.push([`${rtc.connectionCount} kết nối`, `TURN ${rtc.turnAllowed ? 'bật' : 'tắt'}`,
    `Chờ mở kênh tối đa ${durationMs(rtc.timeoutMs)}`, `Đã qua ${rtc.elapsedMs} ms`,
    rtc.connectionIndex != null && `Phát sinh ở kết nối ${rtc.connectionIndex + 1}`].filter(Boolean).join(' | '))
  for (const [index, c] of rtc.connections.entries()) {
    lines.push([`Kết nối ${index + 1}`, `ICE ${c.ice || '—'}`, `Thu thập ICE ${c.gathering || '—'}`,
      `WebRTC ${c.peer || '—'}`, `DTLS ${c.dtls || '—'}`, `SCTP ${c.sctp || '—'}`,
      `DataChannel ${c.channel || 'chưa ghi nhận'}`].join(' | '))
    lines.push([`SDP cục bộ ${c.localSdp ? 'đã đặt' : 'chưa đặt'}`, `SDP từ xa ${c.remoteSdp ? 'đã đặt' : 'chưa đặt'}`,
      `ICE cục bộ ${candidateCounts(c.local)}`, `ICE nhận được ${candidateCounts(c.remote)}`,
      c.selectedLocal && `Cặp đã chọn ${c.selectedLocal} → ${c.selectedRemote || '—'} ${c.protocol || ''}`,
      c.iceError && `Mã lỗi thu thập ICE gần nhất ${c.iceError}`,
      c.channelError && `Lỗi kênh ${c.channelError}`,
      c.sendErrors && `${c.sendErrors} lỗi gửi ICE`, c.addErrors && `${c.addErrors} lỗi thêm ICE`].filter(Boolean).join(' | '))
    const timings = [c.checkingMs != null && `Kiểm tra ICE +${c.checkingMs} ms`,
      c.iceConnectedMs != null && `ICE kết nối +${c.iceConnectedMs} ms`,
      c.peerConnectedMs != null && `WebRTC kết nối +${c.peerConnectedMs} ms`].filter(Boolean)
    if (timings.length) lines.push(timings.join(' | '))
  }
  return lines
}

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
  // Khi chuyển sang HTTPS, bản ghi SQL chỉ còn mốc nhận lần hai.
  const fallback = rows.find(row => row.stage === 'rtc-fallback')
  const acceptedAt = (fallback && rows.find(row => row.stage === 'accepted' && row.ms <= fallback.ms)?.at) || file.acceptedAt
  const acceptedMs = toMs(acceptedAt)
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
    acceptedAt,
    fallback,
    fallbackSummary: fallback ? summarizeFallback(fallback.rtc) : null,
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
    `Thời gian: Tạo ${time(file.createdAt)} | Chấp nhận ${time(analysis.acceptedAt)} | Kết thúc ${time(file.finishedAt)}`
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
    for (const line of rtcLogLines(row.rtc)) lines.push('  ' + line)
  }
  return lines.join('\n')
}
