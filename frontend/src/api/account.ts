import { ApiError, apiRequest, clearAccessToken, getAccessToken, setAccessToken } from './client'
import type { AuthTokenResponse, LoginRequest, RegisterRequest, UserOut } from './types'

export type Profile = UserOut & { avatar_url?: string | null }

export const accountCapabilities = {
  editProfile: false,
  editAvatar: false,
  changePassword: false,
  deleteAccount: false,
} as const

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

  /** Заглушка редактирования профиля: не поддерживается сервером в MVP. */
  async updateProfile(
    _userId: string,
    _patch: { name?: string; avatar_url?: string | null },
  ): Promise<AuthTokenResponse> {
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Операция пока не поддерживается сервером.')
  },

  /** Заглушка смены пароля: не поддерживается сервером в MVP. */
  async changePassword(
    _userId: string,
    _body: { current_password: string; new_password: string },
  ): Promise<AuthTokenResponse> {
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Операция пока не поддерживается сервером.')
  },

  /** Заглушка удаления аккаунта: не поддерживается сервером в MVP. */
  async deleteAccount(_userId: string, _body: { current_password: string }): Promise<void> {
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Операция пока не поддерживается сервером.')
  },
}
