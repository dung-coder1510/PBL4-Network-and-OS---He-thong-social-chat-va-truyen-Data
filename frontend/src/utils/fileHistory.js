import { fileCategory } from './fileDetails.js'

export const FILE_STATES = [
  ['completed', 'Hoàn tất'], ['failed', 'Thất bại'], ['cancelled', 'Đã hủy'],
  ['rejected', 'Đã từ chối'], ['expired', 'Hết hạn'],
]

// Chỉ đổi trạng thái hiển thị khi máy này đã ngừng truyền. Giữ bản gốc cho xử lý giao thức.
export function visibleTransfer(item) {
  if (!item.localFailure || item.savedLocally) return item
  const interrupted = ['offered', 'accepted', 'transferring'].includes(item.status)
  const status = interrupted ? 'failed' : item.status
  return { ...item, status, localPhase: null, localFailure: false, error: status === 'failed' ? item.error : null }
}

export function fileHistory(items, userId, conversations, { filter, category, query }) {
  const term = query.trim().toLowerCase()
  const counts = { all: items.length, received: 0, sent: 0, active: 0 }
  const invitations = [], running = [], history = []
  for (const item of items) {
    const state = item.status
    const sending = item.senderId === userId
    const active = ['offered', 'accepted', 'transferring'].includes(state)
    const group = active ? 'active' : state === 'completed' ? (sending ? 'sent' : 'received') : state
    if (active || state === 'completed') counts[group]++
    if (filter !== 'all' && filter !== group && filter !== state) continue
    if (category !== 'all' && fileCategory(item.fileName) !== category) continue
    if (term) {
      const peer = conversations.get(item.conversationId)?.peer
      const name = peer?.displayName || `#${sending ? item.receiverId : item.senderId}`
      if (![item.fileName, name, '@' + (peer?.username || '')].some(value => value.toLowerCase().includes(term))) continue
    }
    if (state === 'offered' && !sending) invitations.push(item)
    else if (active) running.push(item)
    else history.push(item)
  }
  return { counts, rows: [...invitations, ...running, ...history] }
}
