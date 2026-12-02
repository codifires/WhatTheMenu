import { createContext, useContext, useState, useEffect } from 'react'
import { authAPI } from '../services/api'

const AuthContext = createContext(null)

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem('token')
    const savedUser = localStorage.getItem('user')
    if (token && savedUser) {
      try {
        setUser(JSON.parse(savedUser))
      } catch {
        localStorage.removeItem('user')
      }
      // Verify token is still valid
      authAPI.getMe()
        .then(res => {
          setUser(res.data.data)
          localStorage.setItem('user', JSON.stringify(res.data.data))
        })
        .catch(() => {
          logout()
        })
        .finally(() => setLoading(false))
    } else {
      setLoading(false)
    }
  }, [])

  const login = async (email, password) => {
    const res = await authAPI.login({ email, password })
    const { token, user: loginUser } = res.data?.data || {}
    
    if (token) {
      localStorage.setItem('token', token)
    }
    if (loginUser) {
      setUser(loginUser)
      localStorage.setItem('user', JSON.stringify(loginUser))
    }
    
    // Attempt to enrich with full profile from /api/auth/me (logo, address, etc.)
    try {
      const fullUser = await refreshUser()
      return fullUser || loginUser
    } catch {
      return loginUser
    }
  }

  const refreshUser = async () => {
    try {
      const res = await authAPI.getMe()
      if (res.data?.data) {
        setUser(res.data.data)
        localStorage.setItem('user', JSON.stringify(res.data.data))
        return res.data.data
      }
      return null
    } catch (err) {
      console.warn('Failed to refresh user auth state:', err?.message || err)
      return null
    }
  }

  const logout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, refreshUser, loading }}>
      {children}
    </AuthContext.Provider>
  )
}
