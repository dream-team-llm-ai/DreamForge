import { projectApi } from './mockProject'
import { MockApiError, readStored, writeStored } from './mockStorage'
import type { AuthTokenResponse, LoginRequest, RegisterRequest, UserOut } from './types'

export type Profile = UserOut & { avatar_url?: string | null }

export const accountCapabilities = {
  editProfile: true,
  changePassword: true,
  editAvatar: true,
  deleteAccount: true,
} as const

type Account = { user: UserOut; passwordHash: string; avatarUrl?: string | null }
type StoredSession = AuthTokenResponse & { expiresAt: number }

const accountsKey = 'dreamforge.accounts.v2'
const sessionKey = 'dreamforge.session.v2'
const tokenKey = 'dreamforge.activeToken.v2'
const avatarDataUrlPattern = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
const maxAvatarBytes = 65_536

function toProfile(account: Account): Profile {
  return { ...account.user, avatar_url: account.avatarUrl ?? null }
}

function openSession(user: Profile): AuthTokenResponse {
  const session: AuthTokenResponse = { access_token: crypto.randomUUID(), token_type: 'bearer', user }
  writeStored(tokenKey, session.access_token)
  writeStored(sessionKey, { ...session, expiresAt: Date.now() + 24 * 60 * 60 * 1000 })
  return session
}

async function hashPassword(id: string, password: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id + ':' + password))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

function newUser(name: string, email: string): UserOut {
  return { id: crypto.randomUUID(), name, email, created_at: new Date().toISOString() }
}

function findStoredAccount(userId: string): { accounts: Account[]; index: number; account: Account } {
  const accounts = readStored<Account[]>(accountsKey, [])
  const index = accounts.findIndex(entry => entry.user.id === userId)
  if (index === -1) {
    throw new MockApiError(404, 'NOT_FOUND', 'Аккаунт не найден.')
  }
  return { accounts, index, account: accounts[index] }
}

export async function updateProfile(
  userId: string,
  patch: { name?: string; avatar_url?: string | null },
): Promise<AuthTokenResponse> {
  requireUser(userId)
  const { accounts, index, account } = findStoredAccount(userId)

  let nextName = account.user.name
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim()
    if (trimmed.length < 1 || trimmed.length > 200) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'Имя должно содержать от 1 до 200 символов.')
    }
    nextName = trimmed
  }

  let nextAvatarUrl = account.avatarUrl ?? null
  if (patch.avatar_url !== undefined) {
    if (patch.avatar_url !== null) {
      if (
        typeof patch.avatar_url !== 'string' ||
        !avatarDataUrlPattern.test(patch.avatar_url) ||
        new TextEncoder().encode(patch.avatar_url).length > maxAvatarBytes
      ) {
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Недопустимый формат или размер изображения аватара.')
      }
      nextAvatarUrl = patch.avatar_url
    } else {
      nextAvatarUrl = null
    }
  }

  const updatedAccount: Account = {
    ...account,
    user: { ...account.user, name: nextName },
    avatarUrl: nextAvatarUrl,
  }
  const nextAccounts = accounts.map((entry, idx) => (idx === index ? updatedAccount : entry))
  writeStored(accountsKey, nextAccounts)

  const profile = toProfile(updatedAccount)
  const saved = readStored<StoredSession | null>(sessionKey, null)
  if (saved?.user?.id === userId) {
    writeStored(sessionKey, { ...saved, user: profile })
  }

  if (patch.name !== undefined) {
    projectApi.syncUserNameInProjects(userId, nextName)
  }

  const token = saved?.user?.id === userId ? saved.access_token : readStored<string>(tokenKey, '')
  return { access_token: token, token_type: 'bearer', user: profile }
}

export async function changePassword(
  userId: string,
  body: { current_password: string; new_password: string },
): Promise<AuthTokenResponse> {
  requireUser(userId)
  const { accounts, index, account } = findStoredAccount(userId)
  if (await hashPassword(account.user.id, body.current_password) !== account.passwordHash) {
    throw new MockApiError(401, 'AUTH_INVALID_CREDENTIALS', 'Неверный текущий пароль.')
  }
  if (body.new_password.length < 8 || body.new_password.length > 128) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Новый пароль должен содержать от 8 до 128 символов.')
  }
  const passwordHash = await hashPassword(account.user.id, body.new_password)
  const updatedAccount: Account = { ...account, passwordHash }
  writeStored(accountsKey, accounts.map((entry, idx) => (idx === index ? updatedAccount : entry)))
  return openSession(toProfile(updatedAccount))
}

export async function deleteAccount(
  userId: string,
  body: { current_password: string },
): Promise<void> {
  requireUser(userId)
  const { accounts, account } = findStoredAccount(userId)
  if (await hashPassword(account.user.id, body.current_password) !== account.passwordHash) {
    throw new MockApiError(401, 'AUTH_INVALID_CREDENTIALS', 'Неверный текущий пароль.')
  }
  projectApi.cleanupUserProjects(userId)
  writeStored(accountsKey, accounts.filter(entry => entry.user.id !== userId))
  accountApi.clearSession()
}

export const accountApi = {
  hasAccount(): boolean {
    return readStored<Account[]>(accountsKey, []).length > 0
  },

  findUser(email: string): Profile | undefined {
    const found = readStored<Account[]>(accountsKey, []).find(account => account.user.email === email)
    return found ? toProfile(found) : undefined
  },

  readSession(): AuthTokenResponse | null {
    const saved = readStored<StoredSession | null>(sessionKey, null)
    if (!saved?.access_token || saved.token_type !== 'bearer' || !(saved.expiresAt > Date.now()) ||
        saved.access_token !== readStored(tokenKey, null) || !saved.user?.id) return null
    const user = accountApi.findUser(saved.user.email)
    if (!user || user.id !== saved.user.id) return null
    return { access_token: saved.access_token, token_type: saved.token_type, user }
  },

  clearSession(): void {
    localStorage.removeItem(sessionKey)
    localStorage.removeItem(tokenKey)
  },

  async register({ name, email, password, invite_code }: RegisterRequest): Promise<AuthTokenResponse> {
    email = email.trim().toLowerCase()
    name = name.trim()
    if (!name || name.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        password.length < 8 || password.length > 128) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'Проверьте имя, адрес почты и пароль.')
    }
    if ((invite_code?.trim().length ?? 0) > 128) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'Код приглашения должен содержать не более 128 символов.')
    }
    const user = newUser(name, email)
    const passwordHash = await hashPassword(user.id, password)
    const accounts = readStored<Account[]>(accountsKey, [])
    if (accounts.some(account => account.user.email === email)) {
      throw new MockApiError(409, 'EMAIL_ALREADY_EXISTS', 'Аккаунт с таким адресом уже существует.')
    }
    const account: Account = { user, passwordHash, avatarUrl: null }
    writeStored(accountsKey, [...accounts, account])
    return openSession(toProfile(account))
  },

  async login({ email, password }: LoginRequest): Promise<AuthTokenResponse> {
    email = email.trim().toLowerCase()
    const accounts = readStored<Account[]>(accountsKey, [])
    const account = accounts.find(entry => entry.user.email === email)
    if (account && await hashPassword(account.user.id, password) === account.passwordHash) {
      return openSession(toProfile(account))
    }
    throw new MockApiError(401, 'AUTH_INVALID_CREDENTIALS', 'Неверный адрес почты или пароль.')
  },

  updateProfile,
  changePassword,
  deleteAccount,
}

export function requireUser(userId: string): Profile {
  const session = accountApi.readSession()
  if (!session || session.user.id !== userId) {
    throw new MockApiError(401, 'AUTH_TOKEN_EXPIRED', 'Сессия истекла. Войдите снова.')
  }
  return session.user
}
