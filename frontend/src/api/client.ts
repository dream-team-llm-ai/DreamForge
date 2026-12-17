import type { ErrorCode, ErrorResponse, JsonObject } from './types'

export const API_BASE = '/api/v1'
export const API_TIMEOUT_MS = 90_000
export const TOKEN_STORAGE_KEY = 'dreamforge.auth.token.v1'
export const PENDING_INVITE_ROUTE_KEY = 'df_pending_invite_route'

let cachedToken: string | null | undefined
let unauthorizedHandler: ((failedToken: string | null) => void) | null = null

function readTokenFromStorage(): string | null {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return null
    }
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY)
    return raw && raw.trim() ? raw : null
  } catch {
    return null
  }
}

function writeTokenToStorage(token: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (token === null) {
      if (typeof localStorage.removeItem === 'function') {
        localStorage.removeItem(TOKEN_STORAGE_KEY)
      }
      return
    }
    if (typeof localStorage.setItem === 'function') {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    }
  } catch {
    // Игнорируем ограничения доступа к localStorage в приватных/SSR-средах.
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === TOKEN_STORAGE_KEY || event.key === null) {
      cachedToken = readTokenFromStorage()
    }
  })
}

/** Читает актуальный JWT-токен из localStorage, обновляет кэш памяти и не модифицирует хранилище. */
export function readStoredAccessToken(): string | null {
  cachedToken = readTokenFromStorage()
  return cachedToken
}

function isPendingInviteRoute(path: string): boolean {
  const hashIndex = path.indexOf('#')
  if (hashIndex <= 0) return false
  const pathname = path.slice(0, hashIndex).replace(/\/+$/, '') || '/'
  const fragment = path.slice(hashIndex + 1)
  return pathname === '/invite' && fragment.length > 0 && fragment !== 'login' && fragment !== 'register'
}

/** Сохраняет маршрут приглашения с fragment в sessionStorage на время входа/регистрации. */
export function savePendingInviteRoute(path: string): void {
  if (!isPendingInviteRoute(path)) return
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.setItem === 'function') {
      sessionStorage.setItem(PENDING_INVITE_ROUTE_KEY, path)
    }
  } catch {
    // Игнорируем ограничения доступа к sessionStorage в приватных/SSR-средах.
  }
}

/** Читает сохранённый маршрут приглашения из sessionStorage без его удаления. */
export function readPendingInviteRoute(): string | null {
  try {
    if (typeof sessionStorage === 'undefined' || typeof sessionStorage.getItem !== 'function') {
      return null
    }
    const value = sessionStorage.getItem(PENDING_INVITE_ROUTE_KEY)
    return value && isPendingInviteRoute(value) ? value : null
  } catch {
    return null
  }
}

/** Возвращает сохранённый маршрут приглашения и сразу очищает ключ в sessionStorage. */
export function consumePendingInviteRoute(): string | null {
  const value = readPendingInviteRoute()
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.removeItem === 'function') {
      sessionStorage.removeItem(PENDING_INVITE_ROUTE_KEY)
    }
  } catch {
    // Игнорируем ограничения доступа к sessionStorage в приватных/SSR-средах.
  }
  return value
}

/** Возвращает текущий JWT-токен из кэша памяти или localStorage. */
export function getAccessToken(): string | null {
  if (cachedToken === undefined) {
    cachedToken = readTokenFromStorage()
  }
  return cachedToken
}

/** Сохраняет JWT-токен в кэш памяти и localStorage. */
export function setAccessToken(token: string | null): void {
  const normalized = token && token.trim() ? token : null
  cachedToken = normalized
  writeTokenToStorage(normalized)
}

/** Очищает JWT-токен в кэше памяти и localStorage. */
export function clearAccessToken(): void {
  setAccessToken(null)
}

/** Регистрирует обработчик истечения или невалидности авторизованной сессии. */
export function setUnauthorizedHandler(handler: ((failedToken: string | null) => void) | null): void {
  unauthorizedHandler = handler
}

/** Типизированная ошибка REST API с кодом контракта, деталями и Retry-After. */
export class ApiError extends Error {
  readonly status: number
  readonly code: ErrorCode | (string & {})
  readonly details?: JsonObject | null
  readonly retryAfterSeconds: number | null

  constructor(
    status: number,
    code: ErrorCode | (string & {}),
    message: string,
    details?: JsonObject | null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** Разбирает заголовок Retry-After (секунды или HTTP-дата) и ограничивает диапазон 1..120 с. */
export function parseRetryAfter(header: string | null): number | null {
  if (!header) return null
  const trimmed = header.trim()
  if (!trimmed) return null

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10)
    if (!Number.isFinite(seconds) || seconds <= 0) return null
    return Math.min(120, Math.max(1, seconds))
  }

  const parsedMs = Date.parse(trimmed)
  if (!Number.isFinite(parsedMs)) return null
  const deltaSeconds = Math.ceil((parsedMs - Date.now()) / 1000)
  if (deltaSeconds <= 0) return null
  return Math.min(120, Math.max(1, deltaSeconds))
}

/** Извлекает человекочитаемое сообщение из ApiError или возвращает fallback. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

function stringifyLikePython(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stringifyLikePython).join(', ')}]`
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${stringifyLikePython(v)}`).join(', ')}}`
}

/** Возвращает размер UTF-8 JSON с пробелами ", " и ": " как у Python json.dumps(..., ensure_ascii=False). */
export function pythonJsonByteLength(value: unknown): number {
  return new TextEncoder().encode(stringifyLikePython(value)).length
}

export interface ApiRequestOptions {
  method?: string
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
  auth?: boolean
}

function isErrorResponseShape(value: unknown): value is ErrorResponse {
  if (!value || typeof value !== 'object') return false
  const errorObj = (value as Record<string, unknown>).error
  if (!errorObj || typeof errorObj !== 'object') return false
  const rec = errorObj as Record<string, unknown>
  return typeof rec.code === 'string' && typeof rec.message === 'string'
}

/** Выполняет HTTP-запрос к /api/v1 с таймаутом, Bearer-токеном и обработкой ErrorResponse. */
export async function apiRequest<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  const method = options?.method ?? 'GET'
  const useAuth = options?.auth !== false
  const timeoutMs = options?.timeoutMs ?? API_TIMEOUT_MS
  const callerSignal = options?.signal

  if (callerSignal?.aborted) {
    throw callerSignal.reason instanceof Error
      ? callerSignal.reason
      : new DOMException('Запрос отменён', 'AbortError')
  }

  const controller = new AbortController()
  let timedOut = false
  let callerAborted = false

  const onCallerAbort = () => {
    callerAborted = true
    controller.abort(callerSignal?.reason)
  }
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

  const timeoutId = setTimeout(() => {
    if (!callerAborted) {
      timedOut = true
      controller.abort()
    }
  }, timeoutMs)

  const headers: Record<string, string> = { Accept: 'application/json' }
  const sentToken = useAuth ? getAccessToken() : null
  if (sentToken) {
    headers.Authorization = `Bearer ${sentToken}`
  }

  let serializedBody: string | undefined
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    serializedBody = JSON.stringify(options.body)
  }

  let response: Response
  let rawText = ''
  try {
    response = await fetch(url, {
      method,
      headers,
      body: serializedBody,
      signal: controller.signal,
    })
    rawText = await response.text()
  } catch (error) {
    if (timedOut) {
      throw new ApiError(0, 'LLM_TIMEOUT', 'Превышено время ожидания ответа от сервера.')
    }
    if (callerAborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw error
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Не удалось подключиться к серверу. Проверьте соединение.')
  } finally {
    clearTimeout(timeoutId)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }

  if (response.ok) {
    if (response.status === 204) {
      return undefined as T
    }
    try {
      const payload: unknown = JSON.parse(rawText)
      if (payload !== null && typeof payload === 'object') return payload as T
    } catch {
      // Тело успешного ответа обязано быть JSON-объектом или массивом.
    }
    throw new ApiError(response.status, 'INTERNAL_ERROR', 'Некорректный формат ответа от сервера.')
  }

  let code: ErrorCode | (string & {}) = response.status === 401 ? 'AUTH_TOKEN_EXPIRED' : 'INTERNAL_ERROR'
  let message = `Ошибка сервера (${response.status}).`
  let details: JsonObject | null | undefined

  if (rawText.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawText)
      if (isErrorResponseShape(parsed)) {
        code = parsed.error.code
        message = parsed.error.message
        details = parsed.error.details ?? null
      }
    } catch {
      // Игнорируем не-JSON тело ошибки и используем сообщение по умолчанию.
    }
  }

  const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'))

  if (response.status === 401 && useAuth) {
    if (getAccessToken() === sentToken) {
      clearAccessToken()
    }
    unauthorizedHandler?.(sentToken)
  }

  throw new ApiError(response.status, code, message, details, retryAfterSeconds)
}
