interface Session {
  username: string
  password: string
  deviceIp: string
  expiresAt: number
}

const SESSION_KEY = 'ndm_session'

// 注意：base64 不是加密，只是避免凭据在 sessionStorage 里直接可读；
// 凭据只存 sessionStorage，关闭标签页即失效。
function encode(value: string): string {
  return btoa(encodeURIComponent(value))
}

function decode(value: string): string {
  return decodeURIComponent(atob(value))
}

class SessionManager {
  private session: Session | null = null

  setCredentials(username: string, password: string): void {
    this.session = {
      username,
      password,
      deviceIp: '10.210.255.1',
      expiresAt: Date.now() + 4 * 60 * 60 * 1000,
    }
    this.save()
  }

  logout(): void {
    this.session = null
    this.clear()
  }

  getSession(): Session | null {
    // 检查当前 session 是否已过期
    if (this.session && Date.now() > this.session.expiresAt) {
      this.logout()
      return null
    }
    if (this.session) return this.session

    const stored = sessionStorage.getItem(SESSION_KEY)
    if (!stored) return null

    try {
      const parsed = JSON.parse(stored)
      if (Date.now() > parsed.expiresAt) {
        this.clear()
        return null
      }
      // 解密密码
      this.session = {
        username: decode(parsed.username),
        password: decode(parsed.password),
        deviceIp: parsed.deviceIp,
        expiresAt: parsed.expiresAt,
      }
      return this.session
    } catch {
      this.clear()
      return null
    }
  }

  isExpired(): boolean {
    const session = this.getSession()
    if (!session) return true
    return Date.now() > session.expiresAt
  }

  clear(): void {
    sessionStorage.removeItem(SESSION_KEY)
  }

  private save(): void {
    if (this.session) {
      // 加密后存储
      const encrypted = {
        username: encode(this.session.username),
        password: encode(this.session.password),
        deviceIp: this.session.deviceIp,
        expiresAt: this.session.expiresAt,
      }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(encrypted))
    }
  }
}

export const sessionManager = new SessionManager()
