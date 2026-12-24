export const queryString = values =>
  new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '' && value != null)).toString()

export function parseDate(value) {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const text = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)
    ? `${value}Z`
    : value
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export const time = value => {
  const date = parseDate(value)
  return date ? date.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  }) : 'Chưa ghi nhận'
}

export const timeShort = value => {
  const date = parseDate(value)
  return date ? date.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }) : '—'
}

export const number = value => value == null ? '—' : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 1 })

export function actionIcon(action) {
  if (action === 'DisableUser') return ['lock', 'is-disable']
  if (action === 'EnableUser') return ['unlock', 'is-enable']
  if (action === 'ChangeRole') return ['shield', 'is-security']
  if (action === 'UpdateSettings') return ['settings', 'is-settings']
  if (action === 'CancelTransfer') return ['close', 'is-disable']
  return ['lock', 'is-security']
}

export const actionName = action => ({
  DisableUser: 'Khóa tài khoản',
  EnableUser: 'Mở khóa tài khoản',
  ResetPassword: 'Đặt lại mật khẩu',
  RevokeSessions: 'Thu hồi phiên',
  ChangeRole: 'Đổi quyền',
  CancelTransfer: 'Hủy phiên tệp',
  UpdateSettings: 'Đổi cấu hình',
})[action] || action

export function bytes(value) {
  if (value == null) return '—'
  const unit = value >= 1e9 ? 3 : value >= 1e6 ? 2 : value >= 1000 ? 1 : 0
  return `${number(value / 1000 ** unit)} ${['B', 'KB', 'MB', 'GB'][unit]}`
}

export function durationMs(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return ms < 50 ? '0s' : `${Math.round(ms)} ms`
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) return `${number(ms / 1000)}s`
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) return `${hours}g ${mins}p`
  return secs > 0 ? `${mins}p ${secs}s` : `${mins}p`
}

export function uptime(seconds) {
  if (seconds == null) return '—'
  const total = Math.max(0, Math.floor(seconds))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const mins = Math.floor((total % 3600) / 60)
  if (days > 0) return `${days} ngày ${hours}g`
  if (hours > 0) return `${hours}g ${mins}p`
  if (mins > 0) return `${mins} phút`
  return `${total} giây`
}

export const transportName = value => ({
  'webrtc-direct': 'P2P trực tiếp',
  'webrtc-turn': 'WebRTC TURN',
  webrtc: 'WebRTC P2P',
  https: 'HTTPS Relay',
})[value] || null

export const transportTone = value => {
  if (value === 'https') return 'https'
  if (value === 'webrtc-turn') return 'turn'
  if (value === 'webrtc-direct' || value === 'webrtc') return 'webrtc'
  return ''
}

export const failureName = code => ({
  WEBRTC_FAILED: 'Lỗi kết nối P2P',
  TRANSFER_TIMEOUT: 'Quá thời gian truyền',
  OFFER_TIMEOUT: 'Hết hạn chờ nhận',
  HASH_MISMATCH: 'Sai SHA-256',
  INVALID_CHUNK: 'Dữ liệu mảnh lỗi',
  ADMIN_CANCELLED: 'Admin hủy phiên',
  USER_CANCELLED: 'Người dùng hủy',
  USER_REJECTED: 'Người nhận từ chối',
  ENDPOINT_DISCONNECTED: 'Mất kết nối thiết bị',
  ACCOUNT_DISABLED: 'Tài khoản bị khóa',
  SERVER_STATE_LOST: 'Mất trạng thái sau khởi động lại',
  RELAY_EXPIRED: 'Relay hết hạn chờ',
  RELAY_IDLE_TIMEOUT: 'Quá 60s không có dữ liệu Relay',
  RELAY_FAILED: 'Lỗi đường truyền Relay',
  UNKNOWN: 'Lỗi không xác định',
})[code] || code

export const failureHint = code => ({
  ADMIN_CANCELLED: 'Phiên bị quản trị viên chủ động kết thúc từ bảng điều khiển.',
  RELAY_IDLE_TIMEOUT: 'Sau khi mở phiên, không có mảnh dữ liệu mới nào đi qua máy chủ trong 60 giây.',
  RELAY_EXPIRED: 'Người nhận không bắt đầu tải trong thời gian chờ quy định (5 phút).',
  RELAY_FAILED: 'Luồng truyền qua máy chủ HTTPS bị gián đoạn hoặc hết thời gian chờ 60 giây không có dữ liệu mới.',
  USER_CANCELLED: 'Một trong hai đầu gửi hoặc nhận đã bấm nút hủy.',
  USER_REJECTED: 'Người nhận đã từ chối lời mời nhận tệp.',
  WEBRTC_FAILED: 'Không thiết lập hoặc duy trì được kênh DataChannel giữa hai thiết bị.',
  TRANSFER_TIMEOUT: 'Phiên vượt quá thời hạn xử lý mà không có tiến độ mới.',
  OFFER_TIMEOUT: 'Lời mời hết hạn vì người nhận không phản hồi kịp.',
  HASH_MISMATCH: 'Mã kiểm tra SHA-256 ở đầu nhận không khớp với tệp gốc.',
  INVALID_CHUNK: 'Dữ liệu phân mảnh nhận được không hợp lệ.',
  ENDPOINT_DISCONNECTED: 'Một trong hai người dùng bị mất kết nối SignalR / đóng tab giữa chừng.',
  ACCOUNT_DISABLED: 'Một trong hai tài khoản tham gia vừa bị khóa.',
  SERVER_STATE_LOST: 'Máy chủ backend vừa khởi động lại khi phiên chưa kết thúc.',
  UNKNOWN: 'Đầu cuối hoặc máy chủ đóng phiên không kèm mã lỗi chi tiết.',
})[code] || 'Phiên kết thúc bất thường.'

export const fileStatus = value => ({
  offered: 'Chờ nhận',
  accepted: 'Đã chấp nhận',
  transferring: 'Đang truyền',
  completed: 'Hoàn tất',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
  failed: 'Lỗi',
  expired: 'Hết hạn',
})[value] || value

export const stageName = value => ({
  offered: 'Gửi lời mời',
  accepted: 'Chấp nhận',
  offer: 'Gửi đề nghị WebRTC',
  answer: 'Phản hồi WebRTC',
  negotiating: 'Thương lượng kết nối',
  'rtc-start': 'Khởi tạo WebRTC',
  'rtc-wait': 'Vẫn chờ mở kênh WebRTC',
  'rtc-fallback': 'Chuyển sang HTTPS',
  'rtc-peer': 'Trạng thái khi bên kia chuyển sang HTTPS',
  'https-manual': 'Người gửi chọn gửi qua máy chủ',
  'https-no-webrtc': 'Dùng HTTPS ngay từ đầu vì trình duyệt không hỗ trợ WebRTC',
  'https-no-signalr': 'Dùng HTTPS ngay từ đầu vì SignalR chưa kết nối',
  'channel-open': 'Kênh truyền đã mở',
  connecting: 'Đang kết nối',
  connected: 'Đã kết nối',
  transferring: 'Đang truyền',
  verifying: 'Kiểm tra SHA-256',
  'hash-finalized': 'Chốt mã SHA-256',
  completed: 'Hoàn tất',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
  failed: 'Lỗi',
  expired: 'Hết hạn',
  'failure-report': 'Báo cáo lỗi',
})[value] || value

export const sourceName = value => ({
  backend: 'Máy chủ',
  admin: 'Quản trị viên',
  'client-A': 'Bên gửi',
  'client-B': 'Bên nhận',
})[value] || value

export function parseTransferTopology(file, events = []) {
  const rawProto = file?.protocol || ''
  const match = /^([^:]+)(?::(\d+)c(?:\/(\d+)s)?)?$/.exec(rawProto)
  const protocolBase = match ? match[1] : null
  const parsedConn = match?.[2] ? Number(match[2]) : null
  const parsedStreams = match?.[3] ? Number(match[3]) : null

  const isHttps = file?.transport === 'https' || (protocolBase != null && protocolBase.startsWith('https'))
  let connections = parsedConn
  if (connections == null && protocolBase) {
    if (protocolBase === 'file-v6') connections = 2
    else if (/^file-v[1-5]$/.test(protocolBase) || protocolBase === 'https-stream') connections = 1
    else if (protocolBase === 'file-v7' && file?.id) {
      const offerCount = events.filter(
        item => item.transferId === file.id && item.stage === 'offer',
      ).length
      if (offerCount >= 1) connections = offerCount
    }
  }

  let streams = parsedStreams
  if (streams == null && connections != null) {
    if (isHttps || protocolBase === 'file-v6' || protocolBase === 'file-v7' || /^file-v[1-4]$/.test(protocolBase || '')) {
      streams = connections
    }
  }

  const methodLabel = transportName(file?.transport) || (
    protocolBase?.startsWith('https')
      ? 'HTTPS Relay'
      : protocolBase?.startsWith('file-')
        ? 'WebRTC P2P'
        : 'Chưa ghi nhận'
  )

  const modeLabel = ({
    'https-multipart': 'Đa phần 4 MB (Multipart)',
    'https-stream': 'Luồng liên tục (Stream)',
    'file-v7': 'Đa kết nối tốc độ cao (file-v7)',
    'file-v6': 'Song song 2 kết nối (file-v6)',
    'file-v5': 'Đa kênh DataChannel (file-v5)',
  })[protocolBase] || protocolBase || null

  const compactTag = protocolBase
    ? connections != null
      ? streams != null && !isHttps && streams !== connections
        ? `${protocolBase} - ${connections} KN / ${streams} luồng`
        : `${protocolBase} - ${connections} KN`
      : protocolBase
    : null

  const summaryLine = connections != null
    ? isHttps
      ? `${connections} kết nối HTTP song song`
      : streams != null && streams !== connections
        ? `${connections} kết nối - ${streams} luồng DataChannel`
        : `${connections} kết nối WebRTC${streams != null ? ` - ${streams} luồng` : ''}`
    : (modeLabel || 'Chưa ghi nhận')

  return {
    methodLabel,
    modeLabel,
    protocolBase,
    connections,
    streams,
    compactTag,
    summaryLine,
  }
}

export function usernameTerm(value) {
  return value.trim().replace(/^@/, '')
}
