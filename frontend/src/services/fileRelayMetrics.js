import { createTransferRate } from './fileTransferRate.js'
import { RELAY_PART_BYTES } from './fileRelayMultipart.js'

// Một bộ đo cho mỗi phiên ở tab truyền. Giữ các bộ đếm độc lập vì phần tải lên
// có thể hoàn tất trước khi máy nhận xác nhận, kể cả khi tác vụ gửi đã đóng.
export function createRelayMetrics(transfer, sending, startedAt = performance.now()) {
  const multipart = transfer.relayMode === 'multipart'
  const size = transfer.fileSizeBytes
  const partBytes = multipart ? transfer.relayPartBytes || RELAY_PART_BYTES : null
  let connections = transfer.relayConnectionCount || 1
  let downloaded = 0
  let uploaded = sending && multipart ? 0 : null
  let forwarded = 0
  let retries = 0
  let parts = 0
  let partTime = 0
  const uploadRate = createTransferRate(startedAt)
  const forwardRate = createTransferRate(startedAt)
  const downloadRate = sending ? null : createTransferRate(startedAt)
  uploadRate.sample(0, startedAt)
  forwardRate.sample(0, startedAt)
  downloadRate?.sample(0, startedAt)
  let uploadSpeed = null
  let forwardSpeed = null

  return {
    retry() { retries++ },
    partCompleted(ms) {
      parts++
      partTime += ms
    },
    progress(bytes) {
      if (!sending) downloaded = bytes
      if (multipart && sending) uploaded = Math.max(uploaded, bytes)
    },
    snapshot(update, finished = false, now = performance.now()) {
      // Các phản hồi cùng phiên có thể về sai thứ tự. Số byte đã xác nhận
      // không giảm khi có phản hồi cũ hoặc máy chủ vừa giải phóng phiên.
      if (update) {
        if (!multipart && update.relayConnectionCount > 1)
          connections = update.relayConnectionCount
        forwarded = Math.max(forwarded, update.relayedBytes ?? 0)
        if (multipart && update.relayUploadedBytes != null)
          uploaded = Math.max(uploaded ?? 0, update.relayUploadedBytes)
        if (update.status === 'completed') {
          forwarded = size
          if (multipart) uploaded = size
          if (!sending) downloaded = size
        }
        if (uploaded != null) uploaded = Math.max(uploaded, forwarded)
      }

      // Chỉ lấy mẫu chặng từ xa khi có phản hồi mới, không dùng nhịp đọc
      // từng khung của trình duyệt để tính tốc độ xác nhận.
      const rate = finished ? 'averageBytesPerSecond' : 'bytesPerSecond'
      if (uploaded != null && (sending || update)) uploadSpeed = uploadRate.sample(uploaded, now)[rate]
      if (update) forwardSpeed = forwardRate.sample(forwarded, now)[rate]
      const downloadSpeed = downloadRate?.sample(downloaded, now)[rate]
      return {
        transferredBytes: sending ? uploaded ?? forwarded : downloaded,
        bytesPerSecond: sending ? uploadSpeed ?? forwardSpeed : downloadSpeed,
        relayDiagnostics: {
          multipart, connections, partBytes, retries,
          averagePartMs: parts ? partTime / parts : null,
          uploadedBytes: uploaded, forwardedBytes: forwarded,
          uploadBytesPerSecond: uploadSpeed, forwardBytesPerSecond: forwardSpeed,
          downloadBytesPerSecond: downloadSpeed,
        },
      }
    },
  }
}
