const BASE = '/api'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

let authToken: string | null = null

export function setToken(token: string | null) {
  authToken = token
  if (token) sessionStorage.setItem('rdp_token', token)
  else sessionStorage.removeItem('rdp_token')
}

export function loadToken(): string | null {
  authToken = sessionStorage.getItem('rdp_token')
  return authToken
}

export function currentToken(): string | null {
  return authToken
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  if (authToken) headers.set('Authorization', `Bearer ${authToken}`)

  const response = await fetch(`${BASE}${path}`, { ...init, headers })
  if (!response.ok) {
    let detail = response.statusText
    try {
      const body = await response.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* response had no JSON body */
    }
    throw new ApiError(response.status, detail)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export interface Operator {
  id: string
  email: string
  full_name: string
  role: string
  is_active: boolean
  last_login_at: string | null
}

export interface Monitor {
  index: number
  label: string
  width: number
  height: number
}

export interface SystemInfo {
  hostname?: string
  os?: string
  os_version?: string
  user?: string
  ip?: string
  cpu?: string
  cores?: number
  memory?: string
  agent_version?: string
}

export interface Session {
  id: string
  code: string
  name: string
  mode: 'attended' | 'unattended'
  state: 'pending' | 'active' | 'ended'
  operator_id: string
  device_id: string | null
  created_at: string
  started_at: string | null
  ended_at: string | null
  host_name: string | null
  guest_ip: string | null
  guest_connected: boolean
  // An enrolled, always-on computer that is online right now.
  device_online?: boolean
  guest_joined_at: string | null
  guest_last_seen_at: string | null
  system_info: SystemInfo
  monitors: Monitor[]
}

export interface HistoryEntry {
  id: string
  name: string
  code: string
  kind: string
  state: string
  created_at: string
  started_at: string | null
  ended_at: string | null
  duration_seconds: number | null
}

export interface AuditEvent {
  id: number
  ts: string
  actor_type: string
  actor_id: string | null
  actor_label: string
  action: string
  target_type: string | null
  target_id: string | null
  ip: string | null
  detail: Record<string, unknown>
}

export const api = {
  login: (email: string, password: string) =>
    request<{ access_token: string; expires_in: number }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => request<Operator>('/auth/me'),
  listSessions: (q?: string) =>
    request<Session[]>(`/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getSession: (id: string) => request<Session>(`/sessions/${id}`),
  createSession: () => request<Session>('/sessions', { method: 'POST', body: JSON.stringify({ mode: 'attended' }) }),
  renameSession: (id: string, name: string) =>
    request<Session>(`/sessions/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  endSession: (id: string) =>
    request<Session>(`/sessions/${id}`, { method: 'PATCH', body: JSON.stringify({ state: 'ended' }) }),
  deleteSession: (id: string) => request<void>(`/sessions/${id}`, { method: 'DELETE' }),
  sessionHistory: (id: string) => request<HistoryEntry[]>(`/sessions/${id}/history`),
  sessionLogs: (id: string) => request<AuditEvent[]>(`/sessions/${id}/logs`),
  health: () => request<{ status: string; checks: Record<string, string> }>('/health'),
}

/** Absolute join URL the guest is directed to (Appendix A.5). */
export function joinUrl(): string {
  return `${window.location.origin}/join`
}

export function joinLink(code: string): string {
  return `${window.location.origin}/join?code=${code}`
}

/** URL for a machine's own window (opened by the console's Connect button). */
export function viewerWindowUrl(code: string): string {
  return `${window.location.origin}/viewer?code=${encodeURIComponent(code)}`
}

/** The operator socket's URL. The login token is NOT in it: URLs are written
 * to the reverse proxy's access log, so the token is sent as the socket's
 * first message instead (operatorAuthMessage). */
export function operatorSocketUrl(code: string): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${window.location.host}/api/ws/operator/${code}`
}

/** The first message the operator socket sends, carrying the login token. */
export function operatorAuthMessage(): string {
  return JSON.stringify({ type: 'auth', token: authToken ?? '' })
}

/** Whether Join can start a session now: a guest is already in, or the session
 * belongs to an always-on computer that is online and will start on request. */
export function canJoin(session: Session | null | undefined): boolean {
  if (!session) return false
  return session.guest_connected || (session.mode === 'unattended' && Boolean(session.device_online))
}
