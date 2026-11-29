import { useState } from 'react'
import type { AdminUserRow } from '../../api/adminUsers.api'
import styles from '../academic/Modals.module.css'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'

const REASON_MAX = 500

interface UserStatusModalProps {
  user: AdminUserRow
  submitting: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

/** Qué pasa al dar de baja o reactivar, según el rol. */
function consequences(user: AdminUserRow, deactivating: boolean): string {
  if (user.role === 'PROFESOR') {
    return deactivating
      ? 'No podrá iniciar sesión. Conserva sus comisiones asignadas: en "Asignación de docentes" figura como inactivo para que lo reemplaces.'
      : 'Podrá volver a iniciar sesión y retoma sus comisiones asignadas.'
  }
  return deactivating
    ? 'Se cancelarán sus inscripciones a cursadas que todavía no empezaron y a finales futuros. Las cursadas en curso se conservan. No podrá iniciar sesión.'
    : 'Podrá volver a iniciar sesión e inscribirse. Las inscripciones canceladas no se restauran.'
}

/** RF-10: confirma la baja o reactivación de un alumno o un profesor pidiendo el motivo. */
export default function UserStatusModal({ user, submitting, onClose, onConfirm }: UserStatusModalProps) {
  const [reason, setReason] = useState('')
  const deactivating = user.isActive
  const canConfirm = reason.trim().length > 0 && !submitting

  return (
    <ModalShell
      titleId="user-status-title"
      describedById="user-status-desc"
      title={deactivating ? `Dar de baja a ${user.fullName}` : `Reactivar a ${user.fullName}`}
      subtitle={`DNI ${user.dni}${user.legajo ? ` · Legajo ${user.legajo}` : ''}`}
      closeAriaLabel="Cerrar"
      tone={deactivating ? 'danger' : 'default'}
      canClose={!submitting}
      onRequestClose={onClose}
    >
      <form
        className={styles.formBody}
        onSubmit={(e) => {
          e.preventDefault()
          if (canConfirm) onConfirm(reason.trim())
        }}
      >
        <p id="user-status-desc" className={styles.warningLead}>
          {consequences(user, deactivating)}
        </p>
        <FormField htmlFor="user-status-reason" label="Motivo" required hint={`${reason.length}/${REASON_MAX}`}>
          <textarea
            id="user-status-reason"
            rows={3}
            maxLength={REASON_MAX}
            value={reason}
            placeholder={
              deactivating
                ? user.role === 'PROFESOR'
                  ? 'Ej.: renuncia, licencia, fin de contrato'
                  : 'Ej.: abandono, sanción disciplinaria'
                : 'Ej.: reincorporación'
            }
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        </FormField>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" className={deactivating ? styles.dangerBtn : styles.primaryBtn} disabled={!canConfirm}>
            {submitting ? 'Guardando…' : deactivating ? 'Dar de baja' : 'Reactivar'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
