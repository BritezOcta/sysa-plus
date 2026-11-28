import { useEffect, useState } from 'react'
import { adminUsersApi, type AdminUserRow, type CareerOption, type NewUserPayload } from '../../api/adminUsers.api'
import { NetworkError } from '../../api/httpClient'
import styles from '../academic/Modals.module.css'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'

interface CreateUserModalProps {
  onClose: () => void
  onCreated: (user: AdminUserRow, temporaryPassword: string) => void
}

const ROLE_OPTIONS: { value: AdminUserRow['role']; label: string }[] = [
  { value: 'ALUMNO', label: 'Alumno' },
  { value: 'PROFESOR', label: 'Profesor' },
  { value: 'ADMINISTRADOR', label: 'Administrador' },
]

/** Alta de un alumno, profesor o administrador. La contraseña temporal la genera el sistema. */
export default function CreateUserModal({ onClose, onCreated }: CreateUserModalProps) {
  const [form, setForm] = useState<NewUserPayload>({ role: 'ALUMNO', dni: '', firstName: '', lastName: '', email: '', legajo: '', careerId: '' })
  const [careers, setCareers] = useState<CareerOption[] | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isStudent = form.role === 'ALUMNO'

  useEffect(() => {
    let cancelled = false
    adminUsersApi
      .creationOptions()
      .then((data) => !cancelled && setCareers(data.careers))
      .catch(() => !cancelled && setError('No se pudieron cargar las carreras. Cerrá y volvé a intentar.'))
    return () => {
      cancelled = true
    }
  }, [])

  const set = (field: keyof NewUserPayload) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [field]: e.target.value }))

  const complete =
    /^\d{7,8}$/.test(form.dni.trim()) &&
    form.firstName.trim() !== '' &&
    form.lastName.trim() !== '' &&
    form.email.trim() !== '' &&
    (!isStudent || (form.legajo?.trim() !== '' && form.careerId !== ''))

  async function handleSubmit() {
    setSubmitting(true)
    setError(null)
    try {
      const payload: NewUserPayload = isStudent ? form : { role: form.role, dni: form.dni, firstName: form.firstName, lastName: form.lastName, email: form.email }
      const res = await adminUsersApi.create(payload)
      onCreated(res.user, res.temporaryPassword)
    } catch (err) {
      setError(err instanceof NetworkError ? 'No se pudo conectar con el servidor.' : err instanceof Error ? err.message : 'Error inesperado')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ModalShell
      titleId="create-user-title"
      title="Nuevo usuario"
      subtitle="Se crea con una contraseña temporal que deberá cambiar al primer ingreso."
      closeAriaLabel="Cerrar"
      canClose={!submitting}
      onRequestClose={onClose}
    >
      <form
        className={styles.formBody}
        onSubmit={(e) => {
          e.preventDefault()
          if (complete && !submitting) void handleSubmit()
        }}
      >
        {error && (
          <p className={styles.warningLead} role="alert">
            {error}
          </p>
        )}

        <FormField htmlFor="new-user-role" label="Rol" required>
          <select id="new-user-role" value={form.role} onChange={set('role')}>
            {ROLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </FormField>

        <div className={styles.grid2}>
          <FormField htmlFor="new-user-firstname" label="Nombre" required>
            <input id="new-user-firstname" type="text" maxLength={100} value={form.firstName} onChange={set('firstName')} autoFocus />
          </FormField>
          <FormField htmlFor="new-user-lastname" label="Apellido" required>
            <input id="new-user-lastname" type="text" maxLength={100} value={form.lastName} onChange={set('lastName')} />
          </FormField>
        </div>

        <div className={styles.grid2}>
          <FormField htmlFor="new-user-dni" label="DNI" required hint="7 u 8 números, sin puntos">
            <input id="new-user-dni" type="text" inputMode="numeric" maxLength={8} value={form.dni} onChange={set('dni')} />
          </FormField>
          <FormField htmlFor="new-user-email" label="Email" required>
            <input id="new-user-email" type="email" maxLength={255} value={form.email} onChange={set('email')} />
          </FormField>
        </div>

        {isStudent && (
          <div className={styles.grid2}>
            <FormField htmlFor="new-user-legajo" label="Legajo" required>
              <input id="new-user-legajo" type="text" maxLength={20} value={form.legajo} onChange={set('legajo')} />
            </FormField>
            <FormField
              htmlFor="new-user-career"
              label="Carrera"
              required
              hint={careers && careers.length === 0 ? 'No hay carreras con un plan de estudios activo.' : undefined}
            >
              <select id="new-user-career" value={form.careerId} onChange={set('careerId')} disabled={!careers}>
                <option value="">{careers ? 'Elegí la carrera' : 'Cargando…'}</option>
                {careers?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.plan})
                  </option>
                ))}
              </select>
            </FormField>
          </div>
        )}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" className={styles.primaryBtn} disabled={!complete || submitting}>
            {submitting ? 'Creando…' : 'Crear usuario'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
