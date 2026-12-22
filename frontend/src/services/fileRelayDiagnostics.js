import { requestFileContent } from './apiClient.js'
import { createFileStorage } from './fileStorage.js'
import { streamResponseToDisk } from './fileRelayStream.js'
import { RELAY_CONNECTION_COUNTS } from './fileRelayProtocol.js'

export const RELAY_SAMPLE_BYTES = 110_000_000
// Mẫu chuẩn từ FileRelayDiagnosticsController gồm đúng 110 triệu byte 0.
const SAMPLE_SHA256 = '57308f535ab67d4ca61dcd39793d541978c08472ac95cc293037614692be1b98'

function sampleFile(size) {
  const block = new Blob([new Uint8Array(64_000)])
  const chunks = Array(Math.floor(size / block.size)).fill(block)
  chunks.push(block.slice(0, size % block.size))
  return new Blob(chunks, { type: 'application/octet-stream' })
}

export async function measureRelayPath(token, target, signal, onStage, connections = 1) {
  if (!RELAY_CONNECTION_COUNTS.includes(connections)) throw new Error('Số kết nối HTTPS không hợp lệ.')
  const content = '/files/relay/diagnostics'
  const controller = new AbortController()
  const stop = AbortSignal.any([signal, controller.signal])
  const disk = await createFileStorage(target, stop, RELAY_SAMPLE_BYTES)
  const size = RELAY_SAMPLE_BYTES / connections
  async function parallel(task) {
    const jobs = Array.from({ length: connections }, task)
    try { await Promise.all(jobs) }
    catch (error) {
      controller.abort()
      await Promise.allSettled(jobs)
      throw error
    }
  }

  try {
    onStage('Đang đo tải lên máy chủ…')
    const sample = sampleFile(size)
    const uploadStart = performance.now()
    await parallel(async () => {
      const upload = await requestFileContent(content, { method: 'PUT', body: sample, token, signal: stop })
      if ((await upload.json()).receivedBytes !== size) throw new Error('Phép đo tải lên thiếu byte.')
    })
    const uploadSeconds = (performance.now() - uploadStart) / 1000
    onStage('Đang đo tải xuống và ghi tệp thử…')
    // Mọi luồng trả cùng byte 0. Ghi nối tiếp theo thứ tự đến để không tích các phần chờ trong RAM.
    let queue = Promise.resolve()
    let offset = 0
    const sink = {
      write(_, data) {
        const start = offset
        offset += data.byteLength
        queue = queue.then(() => disk.write(start, data))
        return queue
      },
    }
    const downloadStart = performance.now()
    await parallel(async () => {
      const response = await requestFileContent(content + '?bytes=' + size, { token, signal: stop })
      const received = await streamResponseToDisk(response, sink, stop)
      if (received !== size) throw new Error('Phép đo tải xuống thiếu byte.')
    })
    disk.verify(SAMPLE_SHA256)
    await disk.commit()
    const downloadSeconds = (performance.now() - downloadStart) / 1000
    return { connections, measuredAt: Date.now(), uploadSeconds, downloadSeconds,
      uploadMBps: RELAY_SAMPLE_BYTES / uploadSeconds / 1_000_000,
      downloadMBps: RELAY_SAMPLE_BYTES / downloadSeconds / 1_000_000 }
  } finally { await disk.dispose() }
}
