import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CircleHelp, ArrowRight, MonitorPlay, UsersRound, ArrowLeft, LogOut, ShieldUser } from 'lucide-react'
import { api } from './api'
import { Dialog, Logo, Status, KeyForm, Terms, Privacy } from './common'
import './style.css'
import './home.css'

const Party = lazy(() => import('./Party'))
const Admin = lazy(() => import('./Admin'))
const [, page, rawCode] = location.pathname.split('/')
const code = rawCode?.toUpperCase()
const valid = /^[A-Z2-9]{6}$/.test(code)
const token = location.hash.slice(1)
if (page === 'pair') history.replaceState(null, '', location.pathname)

function Pair() {
  const [error, setError] = useState('')
  useEffect(() => {
    let cancel = false
    const path = 'rooms/' + code + '/pair'
    async function start() {
      if (token) await api(path, { token })
      while (!cancel) {
        const { paired } = await api(path)
        if (paired) {
          location.replace('/remote/' + code)
          return
        }
        await new Promise((done) => setTimeout(done, 1600))
      }
    }
    start().catch((e) => setError(e.message))
    return () => {
      cancel = true
    }
  }, [])
  return (
    <Status>
      <h1>Host remote</h1>
      <p role="status">{error || 'Confirm this phone on the host device to finish pairing.'}</p>
    </Status>
  )
}

function Join() {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = 'rooms/' + code
  useEffect(() => {
    api(path)
      .then((room) => {
        if (room.joined) location.replace('/' + (room.destination || 'party') + '/' + code)
        else setName(room.name)
      })
      .catch((e) => setError(e.message))
  }, [])
  return (
    <Status>
      <h1>{name || (error ? 'Can’t join this room' : 'Finding your party…')}</h1>
      {name && (
        <form
          className="stack"
          onSubmit={async (event) => {
            event.preventDefault()
            setBusy(true)
            try {
              const { destination } = await api(path + '/join', {
                name: new FormData(event.currentTarget).get('name'),
              })
              location.replace('/' + (destination || 'party') + '/' + code)
            } catch (e) {
              setError((e as Error).message)
              setBusy(false)
            }
          }}
        >
          <label>
            Your singer name
            <input autoFocus name="name" className="field" autoComplete="nickname" maxLength={32} required />
          </label>
          <button className="btn primary" disabled={busy}>
            Join party <ArrowRight size={18} />
          </button>
          <Terms />
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Status>
  )
}

function Start({ solo, close }: { solo: boolean; close: () => void }) {
  const [access, setAccess] = useState<{ host: boolean; open: boolean }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('access')
      .then(setAccess)
      .catch((e) => setError(e.message))
  }, [])
  return (
    <Dialog title={solo ? 'Sing on this device' : 'Start a party'} close={close}>
      {!access && !error && <p>Checking access…</p>}
      {access &&
        (!access.host ? (
          <KeyForm done={() => setAccess({ ...access, host: true })} />
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              setBusy(true)
              try {
                const { code } = await api('rooms', {
                  solo,
                  name: data.get('name'),
                  hostName: data.get('singer'),
                })
                location.assign('/' + (solo ? 'sing' : 'host') + '/' + code)
              } catch (e) {
                setError((e as Error).message)
                setBusy(false)
              }
            }}
          >
            {!solo && (
              <label>
                Party name
                <input name="name" className="field" autoFocus placeholder="Karaoke night" maxLength={56} />
              </label>
            )}
            <label>
              Your singer name
              <input
                name="singer"
                className="field"
                autoFocus={solo}
                placeholder={solo ? 'Me' : 'Host'}
                autoComplete="nickname"
                maxLength={32}
              />
            </label>
            <button className="btn primary" disabled={busy}>
              {solo ? 'Choose a song' : 'Create party'} <ArrowRight size={18} />
            </button>
            <Terms />
            {!access.open && (
              <button
                type="button"
                className="text-link"
                onClick={() =>
                  api('access/host', undefined, 'DELETE')
                    .then(close)
                    .catch((e) => setError(e.message))
                }
              >
                <LogOut size={16} /> Forget host access
              </button>
            )}
          </form>
        ))}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {access && !access.host && (
        <button className="text-link" onClick={close}>
          <ArrowLeft size={16} /> Join a party instead
        </button>
      )}
    </Dialog>
  )
}

function Home() {
  const [mode, setMode] = useState<'help' | 'party' | 'solo'>()
  const [entry, setEntry] = useState('')
  const close = () => setMode(undefined)
  return (
    <main className="home">
      <header>
        <Logo dark label={false} />
        <nav aria-label="Utilities">
          <a href="/admin" aria-label="Site admin" title="Site admin">
            <ShieldUser size={22} aria-hidden="true" />
          </a>
          <button aria-label="How to play" title="How to play" onClick={() => setMode('help')}>
            <CircleHelp size={23} aria-hidden="true" />
          </button>
        </nav>
      </header>
      <section className="welcome">
        <h1>
          Karaoke
          <img src="/mic.svg" alt="!" />
        </h1>
        <form
          className="join-box"
          onSubmit={(e) => {
            e.preventDefault()
            location.assign('/join/' + entry)
          }}
        >
          <input
            value={entry}
            onChange={(e) =>
              setEntry(
                e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z2-9]/g, '')
                  .slice(0, 6),
              )
            }
            placeholder="Room code"
            aria-label="Room code"
            autoComplete="off"
            spellCheck={false}
            required
            pattern="[A-Z2-9]{6}"
            title="Enter the six letters or digits from the party screen"
          />
          <button aria-label="Join party">
            Join <ArrowRight size={21} aria-hidden="true" />
          </button>
        </form>
        <div className="home-actions">
          <button className="host" onClick={() => setMode('party')}>
            <UsersRound size={21} aria-hidden="true" /> Start a party
          </button>
          <button
            title="Sing on this device"
            aria-label="Sing here on this device"
            onClick={() => setMode('solo')}
          >
            <MonitorPlay size={21} aria-hidden="true" /> Sing here
          </button>
        </div>
      </section>
      {mode === 'help' && (
        <Dialog title="How to play" close={close}>
          <h3>Join</h3>
          <p>Scan the QR code or enter the room code. Pick a name and add a song to the queue.</p>
          <h3>Start a party</h3>
          <p>
            Open the stage on your TV. Friends can request songs from their phones. Pair your phone in
            Settings to control playback.
          </p>
          <h3>Sing here</h3>
          <p>Sing solo or take turns on one device.</p>
          <Terms />
        </Dialog>
      )}
      {(mode === 'party' || mode === 'solo') && <Start solo={mode === 'solo'} close={close} />}
    </main>
  )
}

function App() {
  if (!page) return <Home />
  if (page === 'privacy') return <Privacy />
  if (page === 'admin') return <Admin />
  if (valid) {
    if (page === 'pair') return <Pair />
    if (page === 'join') return <Join />
    if (['host', 'sing', 'remote', 'stage', 'party'].includes(page)) return <Party page={page} code={code} />
  }
  return (
    <Status>
      <h1>That link doesn’t look right.</h1>
      <p>Try entering the room code on the home screen.</p>
    </Status>
  )
}

createRoot(document.getElementById('root')!).render(
  <Suspense fallback={<Status back={false}>Opening karaoke…</Status>}>
    <App />
  </Suspense>,
)
