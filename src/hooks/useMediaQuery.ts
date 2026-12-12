import { useCallback, useSyncExternalStore } from 'react'

export const useMediaQuery = (query: string): boolean => {
  const subscribe = useCallback(
    (fn: () => void) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', fn)
      return () => mql.removeEventListener('change', fn)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

export const useIsDesktop = () => useMediaQuery('(min-width: 1024px)')
