import { useEffect, useState } from 'react'
import Viewer from '../components/Viewer'
import { setToken, type Session } from '../lib/api'
import { SessionStream, type FrameSource, type StreamState } from '../lib/stream'

const IDLE_STATE: StreamState = {
  connected: false,
  guestConnected: false,
  hostName: null,
  systemInfo: {},
  monitors: [],
  stats: { fps: 0, kbps: 0 },
  privacyMode: null,
  blanked: false,
}

function FullMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-[#0f1726] px-8 text-center text-sm text-white/80">
      <p className="max-w-sm">{children}</p>
    </div>
  )
}

/**
 * One machine in its own browser window (opened by the console's Connect).
 *
 * This window owns exactly one operator socket for one machine - the console
 * list holds none, so there are never two operators on the same machine.
 *
 * It has no sign-in of its own: the console that opened it sends the login
 * token over postMessage (same-origin, from our opener only). A window opened
 * any other way has no opener and shows a short message instead.
 *
 * The viewer, stream.ts and input handling are reused unchanged.
 */
export default function MachineWindow() {
  const params = new URLSearchParams(window.location.search)
  const code = (params.get('code') ?? '').trim()

  const [session, setSession] = useState<Session | null>(null)
  const [authed, setAuthed] = useState(false)
  const [noOpener, setNoOpener] = useState(false)

  const [stream, setStream] = useState<SessionStream | null>(null)
  const [frame, setFrame] = useState<FrameSource | null>(null)
  const [frameSeq, setFrameSeq] = useState(0)
  const [streamState, setStreamState] = useState<StreamState>(IDLE_STATE)

  // Get the login token + session from the console that opened us.
  useEffect(() => {
    const opener = window.opener as Window | null
    if (!code || !opener || opener.closed) {
      setNoOpener(true)
      return
    }
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return
      if (e.source !== window.opener) return
      const data = e.data
      if (!data || data.type !== 'rmm-auth' || data.code !== code) return
      if (typeof data.token === 'string') setToken(data.token)
      if (data.session) setSession(data.session as Session)
      setAuthed(true)
    }
    window.addEventListener('message', onMessage)
    // Ask the opener for the token now that we are listening.
    opener.postMessage({ type: 'rmm-viewer-ready', code }, window.location.origin)
    return () => window.removeEventListener('message', onMessage)
  }, [code])

  // The window title is the machine name.
  useEffect(() => {
    if (session) document.title = `${session.name || session.host_name || code} — remote`
  }, [session, code])

  // One live stream for this window's machine. Mirrors the console's own stream
  // lifecycle; closing the window tears it down cleanly.
  useEffect(() => {
    if (!authed || !session || session.state === 'ended') return
    const s = new SessionStream(
      session.code,
      (canvas) => {
        setFrame(canvas)
        setFrameSeq((n) => n + 1)
      },
      (state) => setStreamState(state),
    )
    s.connect()
    setStream(s)
    const onHide = () => s.close()
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      s.close()
      setStream(null)
    }
  }, [authed, session?.id, session?.code, session?.state])

  if (noOpener) {
    return (
      <FullMessage>
        Open machines from the console. This window needs to be launched with the Connect button,
        so it can sign in. You can close this tab.
      </FullMessage>
    )
  }
  if (!authed || !session || !stream) {
    return <FullMessage>Connecting…</FullMessage>
  }
  return (
    <Viewer
      session={session}
      stream={stream}
      state={streamState}
      frame={frame}
      frameSeq={frameSeq}
      onClose={() => window.close()}
    />
  )
}
