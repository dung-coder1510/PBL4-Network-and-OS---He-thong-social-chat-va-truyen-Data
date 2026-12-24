// Chỉ đếm loại địa chỉ. Không giữ chuỗi candidate, SDP, URL hay thông báo lỗi của trình duyệt.
const types = ['host', 'srflx', 'prflx', 'relay']
const counts = () => ({ host: 0, srflx: 0, prflx: 0, relay: 0 })
const known = (value, choices) => choices.includes(value) ? value : null

export function createIceCounters() {
  return { local: counts(), remote: counts(), addErrors: 0, sendErrors: 0, iceError: null,
    checkingMs: null, iceConnectedMs: null, peerConnectedMs: null, channelError: null }
}

export function countCandidate(counters, candidate) {
  const type = candidate.type ?? /\btyp (host|srflx|prflx|relay)\b/.exec(candidate.candidate)?.[1]
  if (types.includes(type)) counters[type]++
}

function connectionTrace({ pc, iceCounters }, channels) {
  let sctp
  let pair
  try {
    sctp = pc.sctp
    pair = sctp?.transport?.iceTransport?.getSelectedCandidatePair?.()
  } catch { /* Có thể không đọc được thông số khi kết nối đang đóng. */ }
  const states = channels.map(channel => channel?.readyState)
  return {
    ...iceCounters, local: { ...iceCounters.local }, remote: { ...iceCounters.remote },
    localSdp: !!pc.localDescription, remoteSdp: !!pc.remoteDescription,
    gathering: known(pc.iceGatheringState, ['new', 'gathering', 'complete']),
    ice: known(pc.iceConnectionState, ['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed']),
    peer: known(pc.connectionState, ['new', 'connecting', 'connected', 'disconnected', 'failed', 'closed']),
    dtls: known(sctp?.transport?.state, ['new', 'connecting', 'connected', 'failed', 'closed']),
    sctp: known(sctp?.state, ['connecting', 'connected', 'closed']),
    channel: ['closed', 'closing', 'connecting', 'open'].find(state => states.includes(state)) ?? null,
    selectedLocal: known(pair?.local?.type, types), selectedRemote: known(pair?.remote?.type, types),
    protocol: known(pair?.local?.protocol, ['udp', 'tcp']),
  }
}

// Chụp đồng bộ trước khi đóng peer. Không chờ getStats hoặc tạo thêm vòng đo.
export function rtcSnapshot(peer, trigger = null, connectionIndex = null) {
  const connections = []
  // Bất kỳ lỗi đọc thống kê nào cũng không được cản trở yêu cầu chuyển sang HTTPS.
  for (const [index, rtc] of peer.connections.entries()) {
    try {
      connections.push(connectionTrace(rtc, peer.connectionCount === 1 ? peer.channels : [peer.channels[index]]))
    } catch { break }
  }
  return {
    trigger, connectionIndex, turnAllowed: peer.turnAllowed, timeoutMs: peer.handshakeTimeoutMs,
    elapsedMs: Math.round(performance.now() - peer.createdAt), connectionCount: peer.connectionCount,
    connections,
  }
}
