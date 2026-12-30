import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, ArrowRight, type LucideIcon } from 'lucide-react'
import type { ComponentPropsWithoutRef } from 'react'
import { api } from './api'

type IconAction = Omit<ComponentPropsWithoutRef<'button'>, 'children'> & {
  icon: LucideIcon
  label: string
  size?: number
}

export function IconButton({ icon: Icon, label, size = 20, className = '', ...props }: IconAction) {
  return (
    <button type="button" className={'icon-btn ' + className} aria-label={label} title={label} {...props}>
      <Icon size={size} aria-hidden="true" />
    </button>
  )
}

export function Logo({ dark = false, linked = false }: { dark?: boolean; linked?: boolean }) {
  const mark = (
    <picture>
      {!dark && <source media="(prefers-color-scheme: light)" srcSet="/phooey.svg" />}
      <img src="/phooey-dark.svg" alt="phooey!" />
    </picture>
  )
  return (
    <span className={'logo' + (dark ? ' fixed-dark' : '')}>
      {linked ? (
        <>
          <a href="https://www.phooey.foo/" title="Phooey! home">{mark}</a>
          <a href="/" aria-label="Phooey! Karaoke home" title="Karaoke home">karaoke</a>
        </>
      ) : (
        <>{mark}<span>karaoke</span></>
      )}
    </span>
  )
}

export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      className="modal"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-body">
        <div className="row between">
          <h2>{title}</h2>
          <IconButton icon={X} label="Close" onClick={close} />
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function KeyForm({ admin = false, done }: { admin?: boolean; done: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await api('access/' + (admin ? 'admin' : 'host'), { key: new FormData(e.currentTarget).get('key') })
          done()
        } catch (e) {
          setError((e as Error).message)
        } finally {
          setBusy(false)
        }
      }}
    >
      <label>
        {admin ? 'Administrator key' : 'Host access key'}
        <input
          autoFocus
          className="field"
          autoComplete="current-password"
          type="password"
          name="key"
          required
        />
      </label>
      {!admin && <p className="muted">This browser remembers your key for 90 days.</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Checking…' : 'Continue'} <ArrowRight size={18} />
      </button>
    </form>
  )
}

export function Terms() {
  return (
    <small className="terms">
      By continuing, you agree to the{' '}
      <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
        YouTube Terms
      </a>
      . See{' '}
      <a href="/privacy" target="_blank" rel="noreferrer">
        Privacy &amp; storage
      </a>
      .
    </small>
  )
}

export function Status({ children, back = true }: { children: ReactNode; back?: boolean }) {
  return (
    <main className="status stack">
      <Logo />
      {children}
      {back && (
        <a className="btn" href="/">
          Back to home
        </a>
      )}
    </main>
  )
}

export function Privacy() {
  return (
    <Status>
      <h1>Privacy &amp; storage</h1>
      <h3>At the party</h3>
      <p>
        Your display name and accepted requests are visible to the party. The host sees requests awaiting
        approval. Site administrators can see active lobbies, names, request counts and popular songs. Use a
        nickname if you like.
      </p>
      <p>
        This site uses Cloudflare to run the service. Cookies keep your room membership and any host or
        administrator access on this browser. Favorites stay here as local references. You can clear them in
        Favorites. Clearing site data also signs you out and removes access to your current turn.
      </p>
      <h3>Finding and playing songs</h3>
      <p>
        We use YouTube API Services. When you use YouTube search, we send your search terms to YouTube.
        Thumbnails and the embedded player can connect your browser to Google and use cookies or local
        storage. Playback comes directly from YouTube.
      </p>
      <p>
        Read the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> and{' '}
        <a href="https://policies.google.com/privacy">Google Privacy Policy</a>. Contact your party organizer
        for help removing your information.
      </p>
    </Status>
  )
}
