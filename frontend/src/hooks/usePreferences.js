import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { preferences, settingsKey } from '../utils/preferences.js'

const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
function subscribe(notify) {
  systemDark.addEventListener('change', notify)
  return () => systemDark.removeEventListener('change', notify)
}

function load(key) {
  try {
    return preferences(key ? JSON.parse(localStorage.getItem(key)) : null)
  } catch {
    return preferences()
  }
}

export function usePreferences(userId) {
  const key = userId ? settingsKey(userId) : null
  const [state, setState] = useState(() => ({ key, value: load(key) }))
  // Đổi tài khoản ngay trong lần render này, trước khi tạo phiên SignalR mới.
  if (key !== state.key) setState({ key, value: load(key) })
  const { value } = state
  const dark = useSyncExternalStore(subscribe, () => systemDark.matches)
  const theme = value.theme === 'system' ? (dark ? 'dark' : 'light') : value.theme

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.compact = String(value.ui.compactMode)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#18191A' : '#FFFFFF')
  }, [theme, value.ui.compactMode])

  useEffect(() => {
    if (!key) return
    function sync(event) {
      if (event.key === key || event.key === null) setState({ key, value: load(key) })
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])

  function update(group, patch) {
    if (!key) return
    const latest = state.unsaved ? value : load(key)
    const next = group === 'reset' ? preferences()
      : preferences({ ...latest, [group]: group === 'theme' ? patch : { ...latest[group], ...patch } })
    let unsaved = false
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { unsaved = true }
    setState(current => current.key === key ? { key, value: next, unsaved } : current)
  }

  return { value, theme, update, unsaved: state.unsaved }
}
