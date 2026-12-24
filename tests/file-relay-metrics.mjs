import assert from 'node:assert/strict'
import test from 'node:test'
import { createRelayMetrics } from '../frontend/src/services/fileRelayMetrics.js'
import { createFileTransfers } from '../frontend/src/services/fileTransfers.js'
import { describeTransferMethod } from '../frontend/src/utils/fileDetails.js'

const transfer = { fileSizeBytes: 20_000_000, transport: 'https', relayMode: 'multipart', relayConnectionCount: 4 }
const report = { relayUploadedBytes: 12_000_000, relayedBytes: 7_000_000 }

test('upload, local download and receiver acknowledgements use distinct counters', () => {
  const tx = createRelayMetrics(transfer, true, 0)
  const rx = createRelayMetrics(transfer, false, 0)
  tx.progress(12_000_000)
  rx.progress(10_000_000)
  const a = tx.snapshot(report, false, 1000)
  const b = rx.snapshot(report, false, 1000)
  assert.equal(a.bytesPerSecond, 12_000_000)
  assert.equal(b.bytesPerSecond, 10_000_000)
  for (const { relayDiagnostics: stats } of [a, b]) {
    assert.equal(stats.uploadBytesPerSecond, 12_000_000)
    assert.equal(stats.forwardBytesPerSecond, 7_000_000)
    assert.equal(stats.uploadedBytes - stats.forwardedBytes, 5_000_000)
  }
  const stale = tx.snapshot({ relayUploadedBytes: 1, relayedBytes: 1 }, false, 2000)
  assert.equal(stale.relayDiagnostics.uploadedBytes, 12_000_000)
  assert.equal(stale.relayDiagnostics.forwardedBytes, 7_000_000)
  assert.equal(stale.relayDiagnostics.forwardBytesPerSecond, 0)
  const final = tx.snapshot({ status: 'completed', relayedBytes: 0 }, true, 4000)
  assert.equal(final.relayDiagnostics.uploadBytesPerSecond, 5_000_000)
  assert.equal(final.relayDiagnostics.forwardBytesPerSecond, 5_000_000)
  assert.equal(final.transferredBytes, transfer.fileSizeBytes)
})

test('receiver on older server has no upload estimate, legacy stream has no part ACKs', () => {
  const rx = createRelayMetrics(transfer, false, 0)
  const old = rx.snapshot({ relayedBytes: 5 }, false, 1000).relayDiagnostics
  assert.equal(old.uploadedBytes, null)
  assert.equal(old.uploadBytesPerSecond, null)
  const stream = createRelayMetrics({ fileSizeBytes: 50 }, true, 0)
  const result = stream.snapshot({ relayedBytes: 30 }, false, 1000)
  assert.equal(result.transferredBytes, 30)
  assert.equal(result.bytesPerSecond, 30)
  assert.equal(result.relayDiagnostics.multipart, false)
  assert.equal(result.relayDiagnostics.uploadedBytes, null)
})

test('late cancellation preserves measured totals and part size, without claiming the entire file', () => {
  const tx = createRelayMetrics(transfer, true, 0)
  tx.progress(10_000_000)
  tx.retry()
  tx.partCompleted(420)
  tx.partCompleted(220)
  const snapshot = tx.snapshot({ ...report, status: 'cancelled' }, true, 2000)
  const stats = snapshot.relayDiagnostics
  assert.equal(snapshot.transferredBytes, 12_000_000)
  assert.equal(stats.forwardedBytes, 7_000_000)
  assert.equal(stats.retries, 1)
  assert.equal(stats.averagePartMs, 320)
  assert.equal(stats.partBytes, 4_194_304)
  assert.equal(describeTransferMethod({ ...transfer, ...snapshot }, false), 'HTTPS')
})

test('upload completion keeps polling results available until the receiver completes', async t => {
  let notify, current
  const connection = { state: 'Connected', on(name, fn) { if (name === 'FileChanged') notify = fn }, off() {} }
  const done = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/files/configuration'))
      return Response.json({ supportsHttpFileRelay: true, supportsMultipartHttpRelay: true })
    if (path.endsWith('/files/relay'))
      return Response.json({ ...JSON.parse(options.body), id: '9', version: 'AQ==', senderId: 1, receiverId: 2,
        transport: 'https', status: 'offered', relayPartBytes: 4 }, { headers: { 'X-File-Relay-Sender-Key': 'local' } })
    if (path.includes('/parts/')) return Response.json({ relayedBytes: 0 })
    throw new Error('Unexpected request ' + path)
  })
  const manager = createFileTransfers({ connection, userId: 1, token: 'local',
    onChange({ items }) { current = items[0] }, onNotice() {},
    onRelayActivity(active) { if (!active) done.resolve() } })
  t.after(() => manager.dispose())
  const offer = await manager.offer('1', new File(['123456789'], 'test.bin'), null, null, 'https', 2)
  notify({ ...offer, status: 'accepted', relayReady: true, version: 'Ag==' })
  await done.promise
  assert.equal(current.relayDiagnostics.uploadedBytes, 9)
  assert.equal(current.relayDiagnostics.forwardedBytes, 0)
  notify({ ...offer, status: 'transferring', relayedBytes: 4, version: 'Aw==' })
  assert.equal(current.relayDiagnostics.forwardedBytes, 4)
  const end = { ...offer, transport: null, status: 'completed', version: 'BA==' }
  notify(end)
  const snapshot = current.relayDiagnostics
  assert.equal(snapshot.forwardedBytes, 9)
  notify({ ...end, relayedBytes: 0 })
  assert.deepEqual(current.relayDiagnostics, snapshot)
})
