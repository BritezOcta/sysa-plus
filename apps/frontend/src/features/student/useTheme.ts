import { useCallback, useState } from 'react'

export type Theme = 'light' | 'dark'
const KEY = 'sysaplus-theme'

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* localStorage no disponible */
  }
  return null
}

/** Tema del sistema cuando el usuario todavía no eligió uno. */
function systemTheme(): Theme {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => readStored() ?? systemTheme())

  // Se guarda solo cuando el usuario cambia el tema: así, mientras no elija,
  // la app sigue la preferencia del sistema operativo.
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === 'light' ? 'dark' : 'light'
      try {
        localStorage.setItem(KEY, next)
      } catch {
        /* ignorar */
      }
      return next
    })
  }, [])

  return { theme, toggle }
}
