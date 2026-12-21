import { useEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'

export default function ActionMenu({ label, icon, disabled, children, above = false }) {
  const [open, setOpen] = useState(false)
  const [up, setUp] = useState(above)
  const root = useRef(null)
  const trigger = useRef(null)

  useEffect(() => {
    if (!open) return
    function dismiss(event) {
      if (!root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return (
    <div className="action-disclosure" ref={root} onKeyDown={event => {
      if (open && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
      <button className="icon-btn" type="button" ref={trigger} disabled={disabled}
        aria-expanded={open} aria-label={label} title={label} onClick={event => {
          setUp(above || event.currentTarget.getBoundingClientRect().bottom + 118 > window.innerHeight)
          setOpen(value => !value)
        }}><Icon name={icon} /></button>
      {open && <div role="group" aria-label={label} className={`action-options${up ? ' opens-up' : ''}`}
        onClick={event => { if (event.target.closest('button')) close() }}>
        {children}
      </div>}
    </div>
  )
}
