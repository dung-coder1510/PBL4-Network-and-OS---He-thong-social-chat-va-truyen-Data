import { normalizeNotifications } from './notificationState.js'
import { MAX_FILE_CHANNELS, PARALLEL_CONNECTION_COUNT, V7_CONNECTION_COUNTS } from '../services/fileProtocol.js'
import { RELAY_CONNECTION_COUNTS } from '../services/fileRelayProtocol.js'

export const settingsKey = userId => 'pbl4-settings:v2:' + userId

export function preferences(value) {
  const dev = value?.developer
  const ui = value?.ui
  return {
    theme: ['light', 'dark', 'system'].includes(value?.theme) ? value.theme : 'light',
    ui: { compactMode: ui?.compactMode === true, sendWithEnter: ui?.sendWithEnter !== false },
    notifications: normalizeNotifications(value?.notifications),
    developer: {
      enabled: dev?.enabled === true,
      mode: ['connections', 'channels'].includes(dev?.mode) ? dev.mode : 'auto',
      fileChannelCount: Number.isInteger(dev?.fileChannelCount) && dev.fileChannelCount >= 1 &&
        dev.fileChannelCount <= MAX_FILE_CHANNELS ? dev.fileChannelCount : 1,
      webrtcConnectionCount: V7_CONNECTION_COUNTS.includes(dev?.webrtcConnectionCount)
        ? dev.webrtcConnectionCount : PARALLEL_CONNECTION_COUNT,
      relayConnectionCount: RELAY_CONNECTION_COUNTS.includes(dev?.relayConnectionCount)
        ? dev.relayConnectionCount : null,
      allowTurnForFiles: dev?.allowTurnForFiles === true,
    },
  }
}

// null giữ nguyên cơ chế tự chọn của bộ truyền. Hiện số liệu không đổi giao thức.
export function transferOptions(dev) {
  return {
    developerMode: dev.enabled,
    preferredChannelCount: dev.mode === 'channels' ? dev.fileChannelCount : null,
    parallelFileConnections: dev.mode === 'auto' ? null : dev.mode === 'connections',
    webrtcConnectionCount: dev.mode === 'connections' ? dev.webrtcConnectionCount : null,
    relayConnectionCount: dev.relayConnectionCount,
    allowTurnForFiles: dev.allowTurnForFiles,
  }
}
