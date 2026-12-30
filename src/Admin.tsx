import { useState, useEffect } from 'react'
import { ChartColumn, UsersRound, Music2, ListMusic, LogOut } from 'lucide-react'
import { KeyForm, Logo, Status } from './common'
import { api } from './api'
import { AdminPanel } from './AdminPanel'
import { LibraryEditor } from './LibraryEditor'

const sections = [
  ['overview', 'Overview', ChartColumn],
  ['lobbies', 'Lobbies', UsersRound],
  ['songs', 'Songs', Music2],
  ['playlists', 'Playlists', ListMusic],
] as const
type Tab = (typeof sections)[number][0]

export default function Admin() {
  const [tab, setTab] = useState<Tab>('overview')
  const [focus, setFocus] = useState<string>()
  const [dirty, setDirty] = useState(false)
  const [signed, setSigned] = useState<boolean>()
  const [error, setError] = useState('')
  useEffect(() => {
    api('access')
      .then((r) => setSigned(r.admin))
      .catch((e) => setError(e.message))
  }, [])
  if (!signed)
    return (
      <Status>
        <h1>Site administration</h1>
        {signed === false ? (
          <KeyForm admin done={() => setSigned(true)} />
        ) : (
          <p>{error || 'Checking access…'}</p>
        )}
      </Status>
    )
  const canLeave = () => !dirty || window.confirm('Discard unpublished edits and leave the editor?')
  return (
    <div className="admin-shell">
      <header className="bar">
        <a href="/">
          <Logo />
        </a>
        <button
          className="btn"
          onClick={() => {
            if (canLeave())
              api('access/admin', undefined, 'DELETE')
                .then(() => {
                  setDirty(false)
                  setSigned(false)
                })
                .catch((e) => setError(e.message))
          }}
        >
          <LogOut size={18} />
          Sign out
        </button>
      </header>
      <main className="admin-main">
        <h1>Site administration</h1>
        <nav className="tabs" aria-label="Administration">
          {sections.map(([key, name, Icon]) => (
            <button
              key={key}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => {
                if (['overview', 'lobbies'].includes(key)) {
                  if (!canLeave()) return
                  setDirty(false)
                  setFocus(undefined)
                }
                setTab(key)
              }}
            >
              <Icon size={19} />
              {name}
            </button>
          ))}
        </nav>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {tab === 'overview' || tab === 'lobbies' ? (
          <AdminPanel
            tab={tab}
            openLobbies={() => setTab('lobbies')}
            editSong={(id) => {
              setFocus(id)
              setTab('songs')
            }}
          />
        ) : (
          <LibraryEditor tab={tab} focusVideoId={focus} onDirtyChange={setDirty} />
        )}
      </main>
    </div>
  )
}
