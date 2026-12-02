import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DetailPanel from './components/DetailPanel'
import IconRail from './components/IconRail'
import SectionPanel from './components/SectionPanel'
import SessionList from './components/SessionList'
import type { TabKey } from './components/TabStrip'
import JoinPage from './pages/JoinPage'
import LoginPage from './pages/LoginPage'
import MachineWindow from './pages/MachineWindow'
import { api, canJoin, currentToken, viewerWindowUrl, type Session } from './lib/api'
import { useAuth } from './lib/auth'

export default function App() {
  const { operator, loading } = useAuth()

  const path = window.location.pathname.replace(/\/+$/, '')
  // The guest's landing page (section 4) is public: whoever is being helped has
  // no account, so this is checked before anything asks them to sign in.
  const isJoinPage = path === '/join'
  // A machine's own window (opened by Connect). It receives its login token from
  // the console that opened it over postMessage, so it renders before the login
  // gate and never needs its own sign-in.
  const isMachineWindow = path === '/viewer'

  const [sessions, setSessions] = useState<Session[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tab, setTab] = useState<TabKey>('session')
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list')
  const [search, setSearch] = useState('')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renameRequest, setRenameRequest] = useState(0)

  // Machine windows this console has opened, keyed by session code. Used to
  // bring an existing window to the front instead of opening a second one, to
  // answer each window's one-time request for the login token, and to hold off
  // the console auto-refresh while any window is open.
  const windowsRef = useRef<Map<string, Window>>(new Map())
  const sessionsRef = useRef<Session[]>([])
  sessionsRef.current = sessions

  const refresh = useCallback(async () => {
    try {
      const rows = await api.listSessions()
      setSessions(rows)
      setError(null)
      setSelectedId((current) => current ?? rows[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sessions')
    }
  }, [])

  useEffect(() => {
    if (!operator) return
    refresh()
    // Presence changes on the server, not in this tab, so poll it.
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [operator, refresh])

  // Answer a machine window's request for the login token. Same-origin only,
  // and only for a window this console actually opened.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return
      const data = e.data
      if (!data || data.type !== 'rmm-viewer-ready' || typeof data.code !== 'string') return
      const win = windowsRef.current.get(data.code)
      if (!win || e.source !== win) return
      const session = sessionsRef.current.find((s) => s.code === data.code) ?? null
      win.postMessage(
        { type: 'rmm-auth', code: data.code, token: currentToken(), session },
        window.location.origin,
      )
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // A tab left open for hours accumulates stale state; a plain reload clears it
  // and picks up whatever was deployed since. Never while a machine window is
  // open - a reload would drop the window handles that stop us opening a second
  // window (and second socket) for the same machine.
  useEffect(() => {
    const AUTO_REFRESH_MS = 10 * 60 * 1000
    const timer = window.setInterval(() => {
      for (const [code, win] of windowsRef.current) {
        if (win.closed) windowsRef.current.delete(code)
      }
      if (windowsRef.current.size === 0) window.location.reload()
    }, AUTO_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [])

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return sessions
    return sessions.filter(
      (s) =>
        s.name.toLowerCase().includes(needle) ||
        s.code.toLowerCase().includes(needle) ||
        (s.host_name ?? '').toLowerCase().includes(needle),
    )
  }, [sessions, search])

  const selected = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? null,
    [sessions, selectedId],
  )

  if (isMachineWindow) return <MachineWindow />
  if (isJoinPage) return <JoinPage />

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas text-sm text-muted">
        Loading console…
      </div>
    )
  }

  if (!operator) return <LoginPage />

  async function createSession() {
    setCreating(true)
    try {
      const session = await api.createSession()
      await refresh()
      setSelectedId(session.id)
      setTab('session')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the session')
    } finally {
      setCreating(false)
    }
  }

  async function rename(name: string) {
    if (!selected) return
    await api.renameSession(selected.id, name)
    await refresh()
  }

  async function removeSelected() {
    const targets = checked.size > 0 ? [...checked] : selected ? [selected.id] : []
    if (targets.length === 0) return
    for (const id of targets) {
      try {
        await api.deleteSession(id)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not end the session')
      }
    }
    setChecked(new Set())
    if (selected && targets.includes(selected.id)) setSelectedId(null)
    await refresh()
  }

  // Connect opens the machine in its OWN browser window. A machine that already
  // has a window open is brought to the front - never a second window, never a
  // second socket. The window gets the login token via postMessage once it
  // reports it is ready.
  function openViewer() {
    if (!selected || !canJoin(selected)) return
    const code = selected.code
    const existing = windowsRef.current.get(code)
    if (existing && !existing.closed) {
      existing.focus()
      return
    }
    const win = window.open(
      viewerWindowUrl(code),
      `rmm-viewer-${code}`,
      'popup=yes,width=1280,height=820',
    )
    if (!win) {
      setError('Your browser blocked the remote window. Allow pop-ups for this site, then click Connect again.')
      return
    }
    windowsRef.current.set(code, win)
    win.focus()
  }

  // Wide screens show every column at once (Appendix A). A phone has room for
  // one, so it shows the list or the selected session, with a bar to switch.
  const showDetail = mobilePane === 'detail' && Boolean(selected)

  return (
    <div className="flex h-full flex-col min-[1100px]:flex-row">
      <IconRail />
      <SectionPanel sessionCount={sessions.length} onCreate={createSession} creating={creating} />
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-white px-4 py-3 min-[1100px]:hidden">
        {showDetail ? (
          <button
            type="button"
            onClick={() => setMobilePane('list')}
            className="rounded-lg px-2 py-1.5 text-sm font-semibold text-primary"
          >
            ‹ Sessions
          </button>
        ) : (
          <>
            <h1 className="flex-1 text-lg font-semibold text-navy">Support</h1>
            <button
              type="button"
              onClick={createSession}
              disabled={creating}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {creating ? 'Creating…' : 'Create +'}
            </button>
          </>
        )}
      </div>
      <div className={`${showDetail ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 min-[1100px]:contents`}>
      <SessionList
        sessions={visible}
        selectedId={selectedId}
        onSelect={(session) => {
          setSelectedId(session.id)
          setTab('session')
          setMobilePane('detail')
        }}
        onJoin={openViewer}
        onEdit={() => {
          setTab('session')
          setRenameRequest((n) => n + 1)
        }}
        onDelete={removeSelected}
        search={search}
        onSearch={setSearch}
        checked={checked}
        onToggleChecked={(id) =>
          setChecked((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
        }
        onToggleAll={(on) => setChecked(on ? new Set(visible.map((s) => s.id)) : new Set())}
      />
      </div>
      <div className={`${showDetail ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 min-[1100px]:contents`}>
      <DetailPanel
        session={selected}
        tab={tab}
        onTab={setTab}
        onRename={rename}
        onJoin={openViewer}
        editRequest={renameRequest}
      />
      </div>

      {error && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 rounded-lg bg-red-600 px-4 py-2 text-sm text-white shadow-lg"
        >
          {error}
        </div>
      )}
    </div>
  )
}
