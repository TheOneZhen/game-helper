/// <reference types="vite/client" />

import type { DesktopApi } from '@game-helper/shared'

declare global {
  interface Window {
    api: DesktopApi
  }
}

export {}
