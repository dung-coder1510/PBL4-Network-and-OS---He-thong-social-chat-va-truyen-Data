import { useMemo } from 'react'
import { AvatarContext } from '../hooks/useAvatar.js'
import { requestAvatar } from '../services/apiClient.js'

// Dùng chung một yêu cầu cho các tin nhắn có cùng ảnh. Thu hồi URL khi không còn nơi hiển thị.
function imageLoader(token) {
  const entries = new Map()
  return (path, onLoad) => {
    let entry = entries.get(path)
    if (!entry) {
      const abort = new AbortController()
      entry = { abort, count: 0 }
      entries.set(path, entry)
      entry.ready = requestAvatar(path, token, abort.signal).then(blob => {
        if (!abort.signal.aborted) entry.url = URL.createObjectURL(blob)
        return entry.url
      }).catch(() => null)
    }
    entry.count++
    let active = true
    entry.ready.then(url => { if (active) onLoad(url) })
    return () => {
      active = false
      if (--entry.count === 0) {
        entry.abort.abort()
        if (entry.url) URL.revokeObjectURL(entry.url)
        entries.delete(path)
      }
    }
  }
}

export function AvatarProvider({ token, children }) {
  const load = useMemo(() => imageLoader(token), [token])
  return <AvatarContext.Provider value={load}>{children}</AvatarContext.Provider>
}
