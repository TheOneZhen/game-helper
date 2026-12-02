export type StepId = string

export type EventType =
  | 'click'
  | 'longPress'
  | 'swipe'
  | 'wait'
  | 'countBreak'
  | 'scriptCall'
  | 'ocrMatch'
  | 'imageMatch'

export type MatchMode = 'contains' | 'equals' | 'regex'
export type SourceHandle = string

export interface Point {
  x: number
  y: number
}

export interface Region {
  x: number
  y: number
  w: number
  h: number
}

export interface Size {
  width: number
  height: number
}

export interface StepBase {
  id: StepId
  type: EventType
  name: string
  position: Point
  screenshotPath?: string
}

export interface ClickStep extends StepBase {
  type: 'click'
  point: Point
  tapCount?: number
}

export interface LongPressStep extends StepBase {
  type: 'longPress'
  point: Point
  durationMs: number
}

export interface SwipeStep extends StepBase {
  type: 'swipe'
  from: Point
  to: Point
  durationMs: number
}

export interface WaitStep extends StepBase {
  type: 'wait'
  durationMs: number
}

export interface CountBreakStep extends StepBase {
  type: 'countBreak'
  limit: number
}

export interface ScriptCallStep extends StepBase {
  type: 'scriptCall'
  scriptPath: string
}

export interface OcrText {
  id: string
  text: string
}

export interface OcrMatchStep extends StepBase {
  type: 'ocrMatch'
  region: Region
  matchMode: MatchMode
  expectedTexts: OcrText[]
}

export interface ImageMatchStep extends StepBase {
  type: 'imageMatch'
  region: Region
  templatePath: string
  threshold: number
}

export type Step =
  | ClickStep
  | LongPressStep
  | SwipeStep
  | WaitStep
  | CountBreakStep
  | ScriptCallStep
  | OcrMatchStep
  | ImageMatchStep

export interface FlowEdge {
  id: string
  source: StepId
  target: StepId
  sourceHandle?: SourceHandle
}

export interface ScriptDocument {
  version: 1
  meta: {
    name: string
    createdAt: string
    deviceHint?: string
    entryNodeId?: string
  }
  viewport: Size
  nodes: Step[]
  edges: FlowEdge[]
  assets: {
    screenshotsDir: string
    templatesDir: string
  }
}

export interface DeviceInfo {
  serial: string
  state: 'device' | 'offline' | 'unauthorized' | string
  product?: string
  model?: string
  device?: string
}

export type RunStatus =
  | 'start'
  | 'success'
  | 'branch'
  | 'error'
  | 'done'
  | 'paused'
  | 'resumed'
  | 'stopped'

export interface RunProgress {
  stepId: string | null
  status: RunStatus
  message: string
  detail?: Record<string, unknown>
}

export interface OcrLine {
  text: string
  confidence: number
  box: number[][]
}

export interface OcrResponse {
  text: string
  lines: OcrLine[]
}

export interface SimilarityResponse {
  score: number
}

export interface VisionStatus {
  ready: boolean
  port?: number
  modelLoading?: boolean
  progress?: number
  error?: string | null
  message?: string
}

export interface ScreencapResult {
  relativePath: string
  width: number
  height: number
  dataUrl: string
}

export const IpcChannel = {
  adbListDevices: 'adb:listDevices',
  adbSetActive: 'adb:setActive',
  adbScreencap: 'adb:screencap',
  adbWmSize: 'adb:wmSize',
  scriptEnsure: 'script:ensure',
  scriptNew: 'script:new',
  scriptSave: 'script:save',
  scriptLoad: 'script:load',
  scriptRun: 'script:run',
  scriptStop: 'script:stop',
  scriptPause: 'script:pause',
  scriptResume: 'script:resume',
  scriptSetDirty: 'script:setDirty',
  scriptProbe: 'script:probe',
  scriptPick: 'script:pick',
  scriptRunProgress: 'script:runProgress',
  appRequestSaveAndClose: 'app:requestSaveAndClose',
  appCloseNow: 'app:closeNow',
  visionStatus: 'vision:status',
  assetsWriteTemplate: 'assets:writeTemplate',
  assetsCommitScreenshot: 'assets:commitScreenshot',
  assetsRemove: 'assets:remove',
  assetsRead: 'assets:read'
} as const

export interface DesktopApi {
  adb: {
    listDevices(): Promise<DeviceInfo[]>
    setActive(serial: string | null): Promise<void>
    screencap(captureId: string): Promise<ScreencapResult>
    wmSize(): Promise<Size>
  }
  script: {
    ensure(): Promise<{ projectDir: string; scriptPath: string | null }>
    create(): Promise<void>
    save(payload: { document: ScriptDocument; saveAs?: boolean }): Promise<{ path: string } | null>
    load(): Promise<{ path: string; document: ScriptDocument } | null>
    run(document: ScriptDocument): Promise<void>
    stop(): Promise<void>
    pause(): Promise<void>
    resume(): Promise<void>
    setDirty(dirty: boolean): void
    probe(document: ScriptDocument, stepId: string): Promise<string>
    pick(): Promise<string | null>
    onProgress(handler: (event: RunProgress) => void): () => void
  }
  vision: {
    status(): Promise<VisionStatus>
    onStatus(handler: (status: VisionStatus) => void): () => void
  }
  assets: {
    writeTemplate(payload: { stepId: string; dataUrl: string }): Promise<{ relativePath: string }>
    commitScreenshot(payload: { fromRelativePath: string; stepId: string }): Promise<{ relativePath: string }>
    remove(relativePaths: string[]): Promise<void>
    read(relativePath: string): Promise<string>
  }
  app: {
    onRequestSaveAndClose(handler: () => void): () => void
    closeNow(): void
  }
}

export const EVENT_LABEL: Record<EventType, string> = {
  click: '点击',
  longPress: '长按',
  swipe: '滑动',
  wait: '等待',
  countBreak: '计数中断',
  scriptCall: '其他脚本',
  ocrMatch: '文字识别',
  imageMatch: '图像相似'
}

export const DEFAULTS = {
  longPressMs: 1000,
  swipeMs: 300,
  waitMs: 1000,
  countBreakLimit: 1,
  tapCount: 1,
  threshold: 0.85
} as const

export function isConditional(type: EventType): boolean {
  return type === 'ocrMatch' || type === 'imageMatch'
}

export function createEmptyDocument(name = '未命名脚本'): ScriptDocument {
  return {
    version: 1,
    meta: {
      name,
      createdAt: new Date().toISOString()
    },
    viewport: { width: 0, height: 0 },
    nodes: [],
    edges: [],
    assets: {
      screenshotsDir: 'assets/screenshots',
      templatesDir: 'assets/templates'
    }
  }
}

export function defaultStepName(type: EventType, index: number): string {
  return `${EVENT_LABEL[type]} ${index}`
}

export function scaleBetween(from: Size, to: Size): { sx: number; sy: number } {
  if (!from.width || !from.height) return { sx: 1, sy: 1 }
  return { sx: to.width / from.width, sy: to.height / from.height }
}

export function scalePoint(point: Point, sx: number, sy: number): Point {
  return {
    x: Math.max(0, Math.round(point.x * sx)),
    y: Math.max(0, Math.round(point.y * sy))
  }
}

export function scaleRegion(region: Region, sx: number, sy: number): Region {
  return {
    x: Math.max(0, Math.round(region.x * sx)),
    y: Math.max(0, Math.round(region.y * sy)),
    w: Math.max(1, Math.round(region.w * sx)),
    h: Math.max(1, Math.round(region.h * sy))
  }
}

export function matchText(text: string, mode: MatchMode, expected: string): boolean {
  if (mode === 'contains') return text.includes(expected)
  if (mode === 'equals') return text.trim() === expected.trim()
  let expression: RegExp
  try {
    expression = new RegExp(expected)
  } catch {
    throw new Error('正则表达式无效')
  }
  return expression.test(text)
}

export function findEntryNodeId(doc: ScriptDocument): string {
  if (doc.nodes.length === 0) throw new Error('脚本没有步骤')
  if (doc.meta.entryNodeId) {
    if (!doc.nodes.some((node) => node.id === doc.meta.entryNodeId)) {
      throw new Error('入口节点不存在')
    }
    return doc.meta.entryNodeId
  }
  const incoming = new Set(doc.edges.map((edge) => edge.target))
  const roots = doc.nodes.filter((node) => !incoming.has(node.id))
  if (roots.length === 1) return roots[0].id
  if (roots.length === 0) throw new Error('未找到入口节点')
  throw new Error('存在多个入口节点，请在属性面板指定入口')
}

const EVENT_TYPES = new Set<EventType>([
  'click',
  'longPress',
  'swipe',
  'wait',
  'countBreak',
  'scriptCall',
  'ocrMatch',
  'imageMatch'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readPoint(value: unknown, label: string): Point {
  if (!isRecord(value) || typeof value.x !== 'number' || typeof value.y !== 'number') {
    throw new Error(`${label}坐标无效`)
  }
  return { x: value.x, y: value.y }
}

function readRegion(value: unknown): Region {
  if (
    !isRecord(value) ||
    typeof value.x !== 'number' ||
    typeof value.y !== 'number' ||
    typeof value.w !== 'number' ||
    typeof value.h !== 'number'
  ) {
    throw new Error('区域无效')
  }
  return { x: value.x, y: value.y, w: value.w, h: value.h }
}

function readStep(value: unknown): Step {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') {
    throw new Error('步骤缺少 id 或名称')
  }
  if (typeof value.type !== 'string' || !EVENT_TYPES.has(value.type as EventType)) {
    throw new Error(`未知事件类型：${String(value.type)}`)
  }
  const base = {
    id: value.id,
    name: value.name,
    position: readPoint(value.position, '画布'),
    screenshotPath: typeof value.screenshotPath === 'string' ? value.screenshotPath : undefined
  }
  switch (value.type as EventType) {
    case 'click':
      return {
        ...base,
        type: 'click',
        point: readPoint(value.point, '点击'),
        tapCount: typeof value.tapCount === 'number' ? value.tapCount : undefined
      }
    case 'longPress':
      return {
        ...base,
        type: 'longPress',
        point: readPoint(value.point, '长按'),
        durationMs: typeof value.durationMs === 'number' ? value.durationMs : DEFAULTS.longPressMs
      }
    case 'swipe':
      return {
        ...base,
        type: 'swipe',
        from: readPoint(value.from, '滑动起点'),
        to: readPoint(value.to, '滑动终点'),
        durationMs: typeof value.durationMs === 'number' ? value.durationMs : DEFAULTS.swipeMs
      }
    case 'wait':
      return {
        ...base,
        type: 'wait',
        durationMs: typeof value.durationMs === 'number' ? value.durationMs : DEFAULTS.waitMs
      }
    case 'countBreak':
      return {
        ...base,
        type: 'countBreak',
        limit: typeof value.limit === 'number' && value.limit >= 1 ? Math.round(value.limit) : DEFAULTS.countBreakLimit
      }
    case 'scriptCall':
      return {
        ...base,
        type: 'scriptCall',
        scriptPath: typeof value.scriptPath === 'string' ? value.scriptPath : ''
      }
    case 'ocrMatch': {
      const mode = value.matchMode
      if (mode !== 'contains' && mode !== 'equals' && mode !== 'regex') {
        throw new Error('文字匹配模式无效')
      }
      const expectedTexts = Array.isArray(value.expectedTexts)
        ? value.expectedTexts.flatMap((item) => {
            if (!isRecord(item) || typeof item.id !== 'string') return []
            return [{ id: item.id, text: typeof item.text === 'string' ? item.text : '' }]
          })
        : []
      return {
        ...base,
        type: 'ocrMatch',
        region: readRegion(value.region),
        matchMode: mode,
        expectedTexts
      }
    }
    case 'imageMatch':
      return {
        ...base,
        type: 'imageMatch',
        region: readRegion(value.region),
        templatePath: typeof value.templatePath === 'string' ? value.templatePath : '',
        threshold: typeof value.threshold === 'number' ? value.threshold : DEFAULTS.threshold
      }
  }
}

export function parseScriptDocument(input: unknown): ScriptDocument {
  if (!isRecord(input)) throw new Error('脚本格式无效')
  if (input.version !== 1) throw new Error('不支持的脚本版本')
  if (!isRecord(input.meta) || typeof input.meta.name !== 'string') throw new Error('脚本缺少名称')
  if (!isRecord(input.viewport) || typeof input.viewport.width !== 'number' || typeof input.viewport.height !== 'number') {
    throw new Error('脚本缺少视口')
  }
  if (!Array.isArray(input.nodes) || !Array.isArray(input.edges)) throw new Error('脚本缺少节点或连线')
  const nodes = input.nodes.map((node) => readStep(node))
  const edges = input.edges.map((edge) => {
    if (!isRecord(edge) || typeof edge.id !== 'string' || typeof edge.source !== 'string' || typeof edge.target !== 'string') {
      throw new Error('连线无效')
    }
    const handle = typeof edge.sourceHandle === 'string' ? edge.sourceHandle : undefined
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: handle
    } satisfies FlowEdge
  })
  const assets = isRecord(input.assets) ? input.assets : {}
  return {
    version: 1,
    meta: {
      name: input.meta.name,
      createdAt: typeof input.meta.createdAt === 'string' ? input.meta.createdAt : new Date().toISOString(),
      deviceHint: typeof input.meta.deviceHint === 'string' ? input.meta.deviceHint : undefined,
      entryNodeId: typeof input.meta.entryNodeId === 'string' ? input.meta.entryNodeId : undefined
    },
    viewport: { width: input.viewport.width, height: input.viewport.height },
    nodes,
    edges,
    assets: {
      screenshotsDir: typeof assets.screenshotsDir === 'string' ? assets.screenshotsDir : 'assets/screenshots',
      templatesDir: typeof assets.templatesDir === 'string' ? assets.templatesDir : 'assets/templates'
    }
  }
}
