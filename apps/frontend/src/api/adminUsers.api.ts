import { apiRequest } from './httpClient'

export interface AdminUserRow {
  id: string
  dni: string
  fullName: string
  email: string
  role: 'ALUMNO' | 'PROFESOR' | 'ADMINISTRADOR'
  legajo: string | null
  isActive: boolean
  mustChangePassword: boolean
  isLocked: boolean
  lastLoginAt: string | null
  /** Última baja (solo si está dado de baja): motivo, fecha ISO y quién la hizo. */
  deactivation: { reason: string; at: string; byName: string | null } | null
}

export interface NewUserPayload {
  role: AdminUserRow['role']
  dni: string
  firstName: string
  lastName: string
  email: string
  /** Solo alumnos. */
  legajo?: string
  careerId?: string
}

export interface CareerOption {
  id: string
  name: string
  plan: string
}

/** Administrador/Director: usuarios y restablecimiento de contraseña. */
export const adminUsersApi = {
  /** Carreras con plan activo, para inscribir al alumno que se da de alta. */
  creationOptions(): Promise<{ careers: CareerOption[] }> {
    return apiRequest('/admin/users/options')
  },

  /** Alta de usuario: devuelve la contraseña temporal una sola vez. */
  create(payload: NewUserPayload): Promise<{ user: AdminUserRow; temporaryPassword: string }> {
    return apiRequest('/admin/users', { method: 'POST', body: payload })
  },

  search(search: string, role: string, status: '' | 'active' | 'inactive'): Promise<{ users: AdminUserRow[]; limit: number }> {
    const query = new URLSearchParams({ ...(search ? { search } : {}), ...(role ? { role } : {}), ...(status ? { status } : {}) })
    return apiRequest(`/admin/users?${query.toString()}`)
  },

  /** RF-10: dar de baja o reactivar a un alumno o a un profesor (los profesores no cancelan nada). */
  setStatus(
    userId: string,
    status: 'active' | 'inactive',
    reason: string,
  ): Promise<{ id: string; isActive: boolean; cancelledCourses: number; cancelledExams: number }> {
    return apiRequest(`/admin/users/${userId}/status`, { method: 'PATCH', body: { status, reason } })
  },

  resetPassword(userId: string): Promise<{ temporaryPassword: string; fullName: string; dni: string }> {
    return apiRequest(`/admin/users/${userId}/reset-password`, { method: 'POST' })
  },
}
