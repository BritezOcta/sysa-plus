import { useState } from 'react'
import { Icon } from '../components/Icon'
import { AccessibilityMenu } from './AccessibilityMenu'
import styles from './AccessibilityLauncher.module.css'

/**
 * Botón flotante de accesibilidad. Vive fuera de las pantallas con sesión para que
 * las preferencias se puedan ajustar también en el login, el cambio de contraseña
 * y la verificación pública de certificados.
 */
export function AccessibilityLauncher() {
  const [open, setOpen] = useState(false)

  return (
    <>
      {!open && (
        <button
          type="button"
          className={styles.launcher}
          onClick={() => setOpen(true)}
          aria-label="Abrir opciones de accesibilidad"
          aria-haspopup="dialog"
          title="Accesibilidad"
        >
          <Icon name="accessibility" size={22} />
        </button>
      )}
      {open && <AccessibilityMenu onClose={() => setOpen(false)} />}
    </>
  )
}
