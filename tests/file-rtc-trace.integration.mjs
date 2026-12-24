import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { api, sql, testRun } from './text-test-helpers.mjs'

const run = testRun()
try {
  await run.register()
  const [, b, admin] = run.users
  sql(`UPDATE dbo.Users SET Role='Admin' WHERE Id=${admin.id}`)
  const login = await api('/sessions', { method: 'POST', body: { username: run.names[2], password: run.password } })
  const conversation = await api('/conversations', { token: run.tokens[0], method: 'POST', body: { peerUserId: b.id } })
  const [sender, receiver, otherTab] = await Promise.all([0, 1, 1].map(i => run.connect(run.tokens[i])))
  const offer = await sender.invoke('OfferFile', { conversationId: conversation.data.id, clientTransferId: randomUUID(),
    fileName: 'trace.bin', fileSizeBytes: 100, sha256Hex: 'ab'.repeat(32), supportedProtocols: ['file-v7', 'file-v2'] })
  const transferId = offer.id
  await receiver.invoke('AcceptFile', { transferId, expectedVersion: offer.version, protocolVersion: 'file-v7' })
  const start = { turnAllowed: false, elapsedMs: 0, timeoutMs: 12000, connectionCount: 1, connections: [] }
  const report = (hub, stage, rtc) => hub.invoke('ReportFileObservation', { transferId, stage, rtc })
  await assert.rejects(report(otherTab, 'rtc-start', start))
  await report(sender, 'rtc-start', start)
  await report(sender, 'rtc-start', start)
  await report(receiver, 'rtc-start', start)
  const rtc = { ...start, elapsedMs: 12005, connections: [
    { ice: 'checking', gathering: 'complete', peer: 'connecting', channel: 'connecting', localSdp: true, remoteSdp: true,
      local: { host: 2 }, remote: { srflx: 1 }, iceError: 701, address: 'private-ip', sdp: 'private-sdp' },
  ] }
  await report(sender, 'rtc-wait', rtc)
  const path = '/files/' + transferId + '/relay?mode=multipart&connections=4'
  const switchRelay = (index, body) => api(path, { token: run.tokens[index], method: 'POST', body })
  assert.equal((await switchRelay(2, rtc)).status, 404)
  const responses = await Promise.all([0, 1].map(i => switchRelay(i, { ...rtc, trigger: 'HANDSHAKE_TIMEOUT' })))
  assert.ok(responses.every(r => r.status === 200 && r.data.transport === 'https'))
  const dashboard = async () => {
    const data = await api('/admin/monitoring', { token: login.data.accessToken })
    assert.equal(data.status, 200)
    return data.data.metrics.fileEvents.filter(item => item.transferId === transferId)
  }
  const rows = await dashboard()
  assert.equal(rows.filter(row => row.stage === 'rtc-start').length, 2)
  const switches = rows.filter(row => row.stage === 'rtc-fallback')
  assert.equal(switches.length, 1)
  const [event] = switches
  assert.equal(event.rtc.trigger, 'HANDSHAKE_TIMEOUT')
  assert.equal(event.rtc.connections[0].ice, 'checking')
  assert.equal(event.rtc.connections[0].iceError, 701)
  assert.equal(event.reason, null)
  assert.ok(['client-A', 'client-B'].includes(event.source))
  assert.equal(rows.filter(row => row.stage === 'rtc-wait').length, 1)
  assert.equal(rows.filter(row => row.stage === 'rtc-peer').length, 1, 'simultaneous switch keeps the peer snapshot')
  const peer = event.source === 'client-A' ? receiver : sender
  await report(peer, 'rtc-peer', rtc)
  const final = await dashboard()
  assert.equal(final.filter(row => row.stage === 'rtc-peer').length, 1)
  assert.doesNotMatch(JSON.stringify(final), /private-/)
  assert.equal((await api(path, { token: run.tokens[0], method: 'DELETE' })).status, 200)
  const direct = await api('/files/relay', { token: run.tokens[0], method: 'POST', body: {
    conversationId: conversation.data.id, clientTransferId: randomUUID(), fileName: 'manual.bin',
    fileSizeBytes: 1024, sha256Hex: 'ab'.repeat(32), relayOrigin: 'manual',
  } })
  const manualEvents = (await api('/admin/monitoring', { token: login.data.accessToken })).data.metrics.fileEvents
    .filter(row => row.transferId === direct.data.id)
  assert.ok(manualEvents.some(row => row.stage === 'https-manual'))
  assert.ok(!manualEvents.some(row => row.stage === 'rtc-fallback'))
  assert.equal((await api('/files/' + direct.data.id + '/relay', { token: run.tokens[0], method: 'DELETE' })).status, 200)
  console.log('PASS authenticated WebRTC timeline, both endpoints, optional diagnostics, single HTTPS switch')
} finally { await run.cleanup() }
