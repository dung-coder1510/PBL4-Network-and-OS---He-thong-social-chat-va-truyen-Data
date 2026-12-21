import Icon from '../Icon.jsx'

export default function MobileMenuButton() {
  return (
    <button type="button" className="icon-btn mobile-menu-button" aria-label="Mở menu"
      aria-haspopup="dialog" aria-controls="aw-mobile-nav"
      onClick={() => document.getElementById('aw-mobile-nav')?.showModal()}>
      <Icon name="menu" />
    </button>
  )
}
