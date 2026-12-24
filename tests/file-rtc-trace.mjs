import assert from 'node:assert/strict'
import test from 'node:test'
import { createFileTransfers } from '../frontend/src/services/fileTransfers.js'
import { analyzeTransfer, formatPlainLog } from '../frontend/src/features/admin/monitoring/transferDiagnostics.js'

const flush = () => new Promise(resolve => setImmediate(resolve))

async function start(t, { turn = false, count = 1, broken = false } = {}) {
  const handlers = {}, reports = [], switches = [], pcs = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection')
  t.after(() => original ? Object.defineProperty(globalThis, 'RTCPeerConnection', original) : delete globalThis.RTCPeerConnection)
  globalThis.RTCPeerConnection = class {
    constructor() {
      if (broken) throw new Error('private constructor error')
      pcs.push(this)
      this.connectionState = 'connecting'
      this.iceConnectionState = 'checking'
      this.iceGatheringState = 'gathering'
    }
    createDataChannel(label) {
      return this.channel = { label, ordered: true, maxRetransmits: null, maxPacketLifeTime: null,
        readyState: 'connecting', close() {} }
    }
    async createOffer() { return { type: 'offer', sdp: 'private-offer' } }
    async setLocalDescription(desc) { this.localDescription = desc }
    async setRemoteDescription(desc) { this.remoteDescription = desc }
    async addIceCandidate() { throw new Error('private candidate error') }
    close() { this.closed = true }
  }
  let offered
  const connection = { state: 'Connected', connectionId: 'a',
    on(name, fn) { handlers[name] = fn }, off() {},
    async invoke(method, body) {
      if (method === 'OfferFile') return offered = { ...body, id: '219', version: 'AQ==', status: 'offered',
        senderId: 1, receiverId: 2, senderConnectionId: 'a', transport: 'webrtc' }
      if (method === 'ReportFileObservation') reports.push(body)
    },
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/files/configuration')) return Response.json({
      supportsHttpFileRelay: true, supportsWebRtcV7: true, maximumFileChannels: 8, iceServers: [],
    })
    assert.equal(url, '/api/v1/files/219/relay')
    switches.push(JSON.parse(options.body || 'null'))
    return Response.json({ ...offered, version: 'Aw==', transport: 'https' })
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const files = createFileTransfers({ connection, userId: 1, token: 'private-token', allowTurnForFiles: turn,
    onChange() {}, onNotice() {} })
  t.after(() => files.dispose())
  await files.offer('3', new File(['hello'], 'private.bin'))
  handlers.FileChanged({ ...offered, receiverConnectionId: 'b', version: 'Ag==',
    status: 'accepted', protocolVersion: 'file-v7', channelCount: count })
  await flush()
  return { reports, switches, pcs, handlers }
}

test('a stalled handshake logs startup and the last ICE state on the switch itself', async t => {
  const { pcs: [pc], reports, switches, handlers } = await start(t)
  assert.equal(reports[0]?.stage, 'rtc-start')
  pc.onicecandidate({ candidate: { type: 'host', toJSON: () => ({ candidate: 'private 192.0.2.1' }) } })
  pc.onicecandidateerror({ errorCode: 701, url: 'turn:private', errorText: 'private' })
  pc.oniceconnectionstatechange()
  await handlers.FileSignal({ transferId: '219', kind: 'answer', payload: 'private-answer' })
  await handlers.FileSignal({ transferId: '219', kind: 'ice', payload: '{"candidate":"candidate:1 1 udp 1 192.0.2.1 5000 typ srflx"}' })
  await flush()
  t.mock.timers.tick(11999)
  await flush()
  assert.equal(switches.length, 0)
  assert.equal(reports.at(-1).stage, 'rtc-wait')
  t.mock.timers.tick(1)
  await flush()
  assert.equal(switches.length, 1)
  const trace = switches[0]
  assert.equal(trace.trigger, 'HANDSHAKE_TIMEOUT')
  assert.equal(trace.timeoutMs, 12000)
  assert.equal(trace.turnAllowed, false)
  const [row] = trace.connections
  assert.equal(row.ice, 'checking')
  assert.equal(typeof row.checkingMs, 'number')
  assert.equal(row.channel, 'connecting')
  assert.equal(row.remoteSdp, true)
  assert.equal(row.local.host, 1)
  assert.equal(row.remote.srflx, 1)
  assert.equal(row.addErrors, 1)
  assert.equal(row.iceError, 701)
  assert.doesNotMatch(JSON.stringify([reports, switches]), /192\.0\.2|private/)
  assert.ok(pc.closed)
  const file = { id: '219', status: 'completed', transport: 'https', fileSizeBytes: 5,
    createdAt: '2026-12-24T12:00:00Z', acceptedAt: '2026-12-24T12:00:14Z' }
  const events = [
    { transferId: '219', source: 'backend', stage: 'accepted', at: '2026-12-24T12:00:01Z' },
    { transferId: '219', source: 'client-B', stage: 'rtc-fallback', rtc: trace, at: '2026-12-24T12:00:13Z' },
    { transferId: '219', source: 'backend', stage: 'accepted', at: file.acceptedAt },
  ]
  const analysis = analyzeTransfer(file, events)
  assert.equal(analysis.errorCode, null)
  assert.equal(analysis.waitAcceptMs, 1000)
  const log = formatPlainLog(file, analysis)
  assert.match(log, /Bên nhận.*Chuyển sang HTTPS/)
  assert.match(log, /HANDSHAKE_TIMEOUT/)
  assert.match(log, /ICE checking/)
  assert.match(log, /701/)
  assert.match(analysis.fallbackSummary, /ICE vẫn đang kiểm tra/)
})

test('a failed ICE check reports the first failing connection once, even if the peer fails too', async t => {
  const { pcs, switches } = await start(t, { turn: true, count: 2 })
  pcs[1].iceConnectionState = 'failed'
  pcs[1].oniceconnectionstatechange()
  assert.equal(switches.length, 0)
  pcs[0].iceConnectionState = 'failed'
  pcs[0].oniceconnectionstatechange()
  pcs[0].connectionState = 'failed'
  pcs[0].onconnectionstatechange()
  await flush()
  assert.equal(switches.length, 1)
  assert.equal(switches[0].trigger, 'ICE_FAILED')
  assert.equal(switches[0].connectionIndex, 0)
  assert.equal(switches[0].connections.length, 2)
  assert.equal(switches[0].timeoutMs, 20000)
})

test('early close still waits for the grace period and is distinguished from a timeout', async t => {
  const { pcs: [pc], switches, reports } = await start(t)
  pc.channel.readyState = 'closed'
  pc.channel.onclose()
  t.mock.timers.tick(1999)
  await flush()
  assert.equal(switches.length, 0)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(switches[0].trigger, 'CHANNEL_CLOSED')
  t.mock.timers.tick(20000)
  assert.deepEqual(reports.map(row => row.stage), ['rtc-start'])
})

test('constructor failure is diagnosed even with no peer connection', async t => {
  const { reports, switches } = await start(t, { broken: true })
  assert.equal(reports[0].stage, 'rtc-start')
  assert.equal(switches[0].trigger, 'INIT_FAILED')
  assert.deepEqual(switches[0].connections, [])
  assert.doesNotMatch(JSON.stringify(switches), /private/)
})

test('a transport metric that throws never prevents fallback to HTTPS', async t => {
  const { pcs: [pc], switches } = await start(t)
  Object.defineProperty(pc, 'sctp', { get() { throw new Error('private') } })
  pc.channel.onerror({ error: { errorDetail: 'sctp-failure', message: 'private text' } })
  await flush()
  assert.equal(switches[0]?.trigger, 'CHANNEL_ERROR')
  assert.equal(switches[0].connections[0].channelError, 'sctp-failure')
  assert.doesNotMatch(JSON.stringify(switches), /private/)
})
