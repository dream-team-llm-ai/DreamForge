import { apiRequest, clearAccessToken, getAccessToken, setAccessToken } from './client'
import type { AuthTokenResponse, LoginRequest, RegisterRequest, UserOut } from './types'

export type Profile = UserOut

export interface AccountSessionCheck {
  expectedUserId?: string
  expectedToken?: string | null
}

async function updateSession(
  path: string,
  method: 'PATCH' | 'POST',
  body: object,
  check?: AccountSessionCheck,
) {
  const tokenBefore = getAccessToken()
  const session = await apiRequest<AuthTokenResponse>(path, { method, body })
  const expectedToken = check?.expectedToken !== undefined ? check.expectedToken : tokenBefore
  if (
    expectedToken !== null &&
    getAccessToken() === expectedToken &&
    (!check?.expectedUserId || session.user.id === check.expectedUserId)
  ) {
    setAccessToken(session.access_token)
  }
  return session
}

/** HTTP-клиент аутентификации и профиля пользователя. */
export const accountApi = {
  /** Регистрирует нового пользователя и сохраняет полученный JWT-токен. */
  async register(payload: RegisterRequest, signal?: AbortSignal): Promise<AuthTokenResponse> {
    const response = await apiRequest<AuthTokenResponse>('/auth/register', {
      method: 'POST',
      auth: false,
      body: payload,
      signal,
    })
    signal?.throwIfAborted()
    setAccessToken(response.access_token)
    return response
  },

  /** Выполняет вход по email и паролю и сохраняет полученный JWT-токен. */
  async login(payload: LoginRequest, signal?: AbortSignal): Promise<AuthTokenResponse> {
    const response = await apiRequest<AuthTokenResponse>('/auth/login', {
      method: 'POST',
      auth: false,
      body: payload,
      signal,
    })
    signal?.throwIfAborted()
    setAccessToken(response.access_token)
    return response
  },

  /** Загружает профиль текущего авторизованного пользователя. */
  me(signal?: AbortSignal): Promise<Profile> {
    return apiRequest<Profile>('/auth/me', { signal })
  },

  /** Завершает серверную сессию (best-effort) и сбрасывает локальный JWT-токен. */
  async logout(): Promise<void> {
    const request = getAccessToken()
      ? apiRequest<void>('/auth/logout', { method: 'POST' })
      : Promise.resolve()
    clearAccessToken()
    try {
      await request
    } catch {
      // Локальный выход должен завершиться даже при сетевой ошибке или истёкшем токене.
    }
  },

  /** Сбрасывает локальную JWT-сессию. */
  clearSession(): void {
    clearAccessToken()
  },

  /** Проверяет наличие сохранённого JWT-токена. */
  hasToken(): boolean {
    return Boolean(getAccessToken())
  },

  updateProfile(
    patch: { name: string; email?: string; username?: string | null; avatar_url?: string | null; current_password?: string },
    check?: AccountSessionCheck,
  ) {
    return updateSession('/auth/me', 'PATCH', patch, check)
  },

  changePassword(body: { current_password: string; new_password: string }, check?: AccountSessionCheck) {
    return updateSession('/auth/me/password', 'POST', body, check)
  },

  requestPasswordReset(email: string, signal?: AbortSignal) {
    return apiRequest<{ accepted: boolean }>('/auth/password-reset/request', {
      method: 'POST', auth: false, body: { email }, signal,
    })
  },

  resetPassword(body: { email: string; code: string; new_password: string }, signal?: AbortSignal) {
    return apiRequest<{ updated: boolean }>('/auth/password-reset/confirm', {
      method: 'POST', auth: false, body, signal,
    })
  },

  requestEmailCode(change?: { email: string; current_password: string }) {
    const action = change ? 'email-change' : 'email-verification'
    return apiRequest<{ accepted: boolean }>(`/auth/me/${action}/request`, {
      method: 'POST', body: change,
    })
  },

  confirmEmailCode(code: string, change = false, check?: AccountSessionCheck) {
    const action = change ? 'email-change' : 'email-verification'
    return updateSession(`/auth/me/${action}/confirm`, 'POST', { code }, check)
  },

  deleteAccount(body: { current_password: string }): Promise<void> {
    return apiRequest<void>('/auth/me', { method: 'DELETE', body })
  },
}
