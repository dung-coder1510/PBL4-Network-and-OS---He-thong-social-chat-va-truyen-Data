// One store per signed-in session. No message text is persisted to browser storage.
export function createChatDrafts() {
  const drafts = new Map()
  const listeners = new Set()
  return {
    read: id => drafts.get(id) ?? '',
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    write(id, text) {
      if (text) drafts.set(id, text)
      else drafts.delete(id)
      for (const notify of listeners) notify()
    },
  }
}
