import { apiRequest, clearAccessToken, getAccessToken, setAccessToken } from './client'
import type { AuthTokenResponse, LoginRequest, RegisterRequest, UserOut } from './types'

export type Profile = UserOut

async function updateSession(path: string, method: 'PATCH' | 'POST', body: object) {
  const session = await apiRequest<AuthTokenResponse>(path, { method, body })
  setAccessToken(session.access_token)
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

  /** Сбрасывает локальную JWT-сессию. */
  clearSession(): void {
    clearAccessToken()
  },

  /** Проверяет наличие сохранённого JWT-токена. */
  hasToken(): boolean {
    return Boolean(getAccessToken())
  },

  updateProfile(patch: { name: string; email?: string; username?: string | null; avatar_url?: string | null; current_password?: string }) {
    return updateSession('/auth/me', 'PATCH', patch)
  },

  changePassword(body: { current_password: string; new_password: string }) {
    return updateSession('/auth/me/password', 'POST', body)
  },

  deleteAccount(body: { current_password: string }): Promise<void> {
    return apiRequest<void>('/auth/me', { method: 'DELETE', body })
  },
}
