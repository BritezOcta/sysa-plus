export const AUTH_RULES = {
  DNI_PATTERN: '[0-9]{7,8}',
  DNI_MAX_LENGTH: 8,
} as const

export const INSTITUTION_BRAND = {
  ACRONYM: 'UTN',
  CAMPUS_NAME: 'Facultad Regional General Pacheco',
  CAMPUS_BADGE: 'UTN · FRGP',
  SYSTEM_NAME: 'SysA+',
  /** Contacto para quien olvidó la contraseña (se muestra en el login). Configurable con VITE_SUPPORT_EMAIL. */
  SUPPORT_EMAIL: import.meta.env.VITE_SUPPORT_EMAIL || 'octavio.britez05@gmail.com',
  SYSTEM_SUBTITLE: 'Sistema Académico',
  MODULE_SUBTITLE:
    'Dirección Académica · Gestión de Planes y Correlatividades',
  CAMPUS_IMAGE_ALT: 'Edificio de la UTN Facultad Regional General Pacheco',
  LOGO_ALT: 'Logo de la Universidad Tecnológica Nacional',
} as const
