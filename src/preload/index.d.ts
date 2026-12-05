import type { OmnituxApi } from '../shared/types'

declare global {
  interface Window {
    omnitux: OmnituxApi
  }
}
