import type { MatchMode, Point, Region } from '@game-helper/shared'

export interface AnnotationResult {
  name: string
  tapCount?: number
  durationMs?: number
  expectedTexts?: { id?: string; text: string }[]
  matchMode?: MatchMode
  threshold?: number
  imagePoint?: Point
  imageFrom?: Point
  imageTo?: Point
  imageRegion?: Region
  templateDataUrl?: string
}
