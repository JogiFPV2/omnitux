import { useCallback, useEffect, useState } from 'react'
import type { SystemInfo } from '../../../shared/types'

export function useSystemInfo() {
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const refresh = useCallback(() => {
    setInfo(null)
    window.omnitux.getSystemInfo().then(setInfo)
  }, [])
  useEffect(refresh, [refresh])
  return { info, refresh }
}
