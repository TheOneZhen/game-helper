import { EVENT_LABEL, type EventType, type Step } from '@game-helper/shared'

export const KIND_COLOR: Record<EventType, string> = {
  click: '#e0a15a',
  longPress: '#d47a4a',
  swipe: '#79b8ff',
  wait: '#8d93a1',
  countBreak: '#e06a6a',
  scriptCall: '#d4a017',
  ocrMatch: '#7dcea0',
  imageMatch: '#c39bff'
}

export function summarize(step: Step): string {
  switch (step.type) {
    case 'click':
      return `(${step.point.x}, ${step.point.y}) ×${step.tapCount ?? 1}`
    case 'longPress':
      return `(${step.point.x}, ${step.point.y}) ${step.durationMs}ms`
    case 'swipe':
      return `(${step.from.x}, ${step.from.y}) → (${step.to.x}, ${step.to.y})`
    case 'wait':
      return `${step.durationMs} ms`
    case 'countBreak':
      return `第 ${step.limit} 次停止`
    case 'scriptCall':
      return fileName(step.scriptPath) || '未选择脚本'
    case 'ocrMatch':
      return step.expectedTexts.map((item) => item.text || '（空）').join(' / ') || '（空）'
    case 'imageMatch':
      return `阈值 ${step.threshold.toFixed(2)}`
  }
}

function fileName(path: string): string {
  const parts = path.split(/[/\\]/)
  return parts[parts.length - 1] || path
}

export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function eventLabel(type: EventType): string {
  return EVENT_LABEL[type]
}
