import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { authApi } from '../services/authApi.js'

function AuthPage({ onAuthenticated, notice = '' }) {
  const [register, setRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])

  function selectMode(nextRegister) {
    if (register === nextRegister || busy) return
    setRegister(nextRegister)
    setError('')
    setSuccess('')
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setShowConfirmPassword(false)
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    if (register && password !== confirmPassword) {
      setError('Hai mật khẩu chưa khớp.')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      if (register) {
        await authApi.register({ username: username.trim(), displayName: displayName.trim(), password }, controller.signal)
        setRegister(false)
        setUsername(username.trim().toLowerCase())
        setPassword('')
        setConfirmPassword('')
        setShowPassword(false)
        setShowConfirmPassword(false)
        setSuccess('Tạo tài khoản thành công. Bạn đăng nhập để tiếp tục nhé.')
      } else {
        const session = await authApi.login({ username: username.trim(), password }, controller.signal)
        session.user = await authApi.getMe(session.accessToken, controller.signal)
        onAuthenticated(session)
      }
    } catch (failure) {
      if (failure.name !== 'AbortError') setError(failure.message)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <section className="auth-stage">
      <svg
        className="auth-mesh"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="auth-arc" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.06" />
            <stop offset="50%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.06" />
          </linearGradient>
        </defs>

        <g fill="none" strokeWidth="1.2">
          <circle cx="190" cy="430" r="56" stroke="currentColor" opacity="0.22" />
          <circle cx="190" cy="430" r="118" stroke="currentColor" opacity="0.13" />
          <circle cx="190" cy="430" r="196" stroke="currentColor" opacity="0.07" />

          <circle cx="1250" cy="470" r="56" stroke="currentColor" opacity="0.22" />
          <circle cx="1250" cy="470" r="118" stroke="currentColor" opacity="0.13" />
          <circle cx="1250" cy="470" r="196" stroke="currentColor" opacity="0.07" />

          <path d="M 190 430 C 430 160, 1010 175, 1250 470" stroke="url(#auth-arc)" />
          <path d="M 190 430 C 500 325, 940 575, 1250 470" stroke="url(#auth-arc)" strokeDasharray="6 6" />
          <path d="M 190 430 C 440 715, 1000 725, 1250 470" stroke="url(#auth-arc)" opacity="0.8" />
        </g>

        <g fill="currentColor">
          <circle cx="190" cy="430" r="5" opacity="0.45" />
          <circle cx="1250" cy="470" r="5" opacity="0.45" />
          <circle cx="525" cy="242" r="3.5" opacity="0.28" />
          <circle cx="915" cy="656" r="3.5" opacity="0.28" />
        </g>
      </svg>

      <header className="auth-topbar">
        <div className="brand">
          <span className="brand-logo">N</span>
          <span className="brand-name">Nối<span className="brand-dot">.</span></span>
        </div>
        <span className="auth-topbar-meta">Nhắn tin &amp; Truyền tệp P2P</span>
      </header>

      <main className="auth-center">
        <div className="auth-card">
          <div className="auth-tabs" role="tablist" aria-label="Chế độ tài khoản">
            <button
              type="button"
              role="tab"
              aria-selected={!register}
              disabled={busy}
              onClick={() => selectMode(false)}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={register}
              disabled={busy}
              onClick={() => selectMode(true)}
            >
              Đăng ký
            </button>
          </div>

          <div className="auth-head">
            <h1>{register ? 'Tạo tài khoản mới' : 'Chào mừng trở lại'}</h1>
            <p>
              {register
                ? 'Bắt đầu trò chuyện và chia sẻ tệp lớn tới 10 GB.'
                : 'Đăng nhập để tiếp tục trò chuyện và chia sẻ tệp.'}
            </p>
          </div>

          {(success || notice) && <p className="auth-notice" role="status">{success || notice}</p>}

          <form onSubmit={submit} aria-busy={busy}>
            <fieldset className="auth-fields" disabled={busy}>
              {register ? (
                <div className="auth-field-row">
                  <div className="form-field">
                    <label htmlFor="auth-name">Họ và tên</label>
                    <input
                      id="auth-name"
                      name="displayName"
                      autoComplete="name"
                      placeholder="Nguyễn Văn A"
                      value={displayName}
                      onChange={e => setDisplayName(e.target.value)}
                      maxLength={100}
                      required
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="auth-user">Tên đăng nhập</label>
                    <input
                      id="auth-user"
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="3–32 ký tự (a-z, 0-9, ., _)"
                      title="3–32 ký tự: chữ không dấu, số, dấu chấm hoặc gạch dưới."
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      minLength={3}
                      maxLength={32}
                      pattern="[a-zA-Z0-9_.]+"
                      required
                    />
                  </div>
                </div>
              ) : (
                <div className="form-field">
                  <label htmlFor="auth-user">Tên đăng nhập</label>
                  <input
                    id="auth-user"
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    maxLength={32}
                    required
                  />
                </div>
              )}

              <div className="form-field">
                <label htmlFor="auth-password">Mật khẩu</label>
                <div className="password-input-wrap">
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={register ? 'new-password' : 'current-password'}
                    placeholder={register ? 'Tối thiểu 12 ký tự' : undefined}
                    title={register ? '12–128 ký tự, hỗ trợ khoảng trắng.' : undefined}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    minLength={register ? 12 : undefined}
                    maxLength={128}
                    required
                  />
                  <button
                    className="password-toggle-btn"
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    aria-label={showPassword ? 'Ẩn ký tự' : 'Hiện ký tự'}
                    aria-pressed={showPassword}
                  >
                    <Icon name="eye" size="ico-sm" />
                  </button>
                </div>
              </div>

              {register && (
                <div className="form-field">
                  <label htmlFor="auth-confirm">Nhập lại mật khẩu</label>
                  <div className="password-input-wrap">
                    <input
                      id="auth-confirm"
                      name="confirmPassword"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      maxLength={128}
                      required
                    />
                    <button
                      className="password-toggle-btn"
                      type="button"
                      onClick={() => setShowConfirmPassword(value => !value)}
                      aria-label={showConfirmPassword ? 'Ẩn ký tự' : 'Hiện ký tự'}
                      aria-pressed={showConfirmPassword}
                    >
                      <Icon name="eye" size="ico-sm" />
                    </button>
                  </div>
                </div>
              )}

              {error && <p className="form-error" role="alert">{error}</p>}

              <button className="btn btn--primary auth-submit" type="submit">
                {busy ? 'Đang xử lý…' : register ? 'Tạo tài khoản' : 'Đăng nhập'}
              </button>
            </fieldset>
          </form>
        </div>

        <footer className="auth-footer">
          <span><Icon name="activity" size="ico-sm" />P2P trực tiếp</span>
          <span aria-hidden="true">-</span>
          <span><Icon name="folder" size="ico-sm" />Tệp lớn tới 10 GB</span>
          <span aria-hidden="true">-</span>
          <span><Icon name="shield" size="ico-sm" />Toàn vẹn dữ liệu</span>
        </footer>
      </main>
    </section>
  )
}

export default AuthPage
