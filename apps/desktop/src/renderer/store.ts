import {
  DEFAULTS,
  createEmptyDocument,
  defaultStepName,
  isConditional,
  type ClickStep,
  type CountBreakStep,
  type ScriptCallStep,
  type EventType,
  type FlowEdge,
  type ImageMatchStep,
  type LongPressStep,
  type OcrMatchStep,
  type Point,
  type RunProgress,
  type ScriptDocument,
  type Size,
  type SourceHandle,
  type Step,
  type SwipeStep,
  type VisionStatus,
  type DeviceInfo,
  type WaitStep
} from '@game-helper/shared'
import { create } from 'zustand'
import type { AnnotationResult } from './lib/annotation'
import { errorMessage } from './lib/format'

export interface AnnotatorSession {
  stepId: string
  eventType: Exclude<EventType, 'wait' | 'countBreak' | 'scriptCall'>
  mode: 'create' | 'reannotate'
  dataUrl: string
  imageWidth: number
  imageHeight: number
  relativePath: string
  preset: {
    name: string
    tapCount?: number
    durationMs?: number
    expectedTexts?: { id?: string; text: string }[]
    matchMode?: OcrMatchStep['matchMode']
    threshold?: number
  }
}

export interface LogItem {
  id: string
  time: number
  status: string
  message: string
}

interface EditorState {
  document: ScriptDocument
  scriptPath: string | null
  selectedId: string | null
  dirty: boolean
  devices: DeviceInfo[]
  activeSerial: string | null
  screenSize: Size | null
  runState: 'idle' | 'running' | 'paused'
  runningStepId: string | null
  logs: LogItem[]
  banner: string | null
  busy: string | null
  refreshing: boolean
  annotator: AnnotatorSession | null
  waitOpen: boolean
  countBreakOpen: boolean
  vision: VisionStatus
  bootstrap: () => Promise<void>
  refreshDevices: (quiet?: boolean) => Promise<void>
  selectDevice: (serial: string | null) => Promise<void>
  beginCreate: (type: EventType) => Promise<void>
  beginReannotate: (stepId: string) => Promise<void>
  confirmAnnotator: (result: AnnotationResult) => Promise<void>
  cancelAnnotator: () => Promise<void>
  addWait: (durationMs: number) => void
  setWaitOpen: (open: boolean) => void
  addCountBreak: (limit: number) => void
  addScriptCall: () => Promise<void>
  replaceScriptCall: (id: string) => Promise<void>
  setCountBreakOpen: (open: boolean) => void
  updateStep: (id: string, patch: object) => void
  setOcrTexts: (id: string, texts: { id: string; text: string }[]) => void
  updateNodePosition: (id: string, position: Point) => void
  removeNode: (id: string) => Promise<void>
  removeEdge: (id: string) => void
  connect: (connection: { source: string; target: string; sourceHandle?: string | null }) => void
  setEntry: (id: string) => void
  setScriptName: (name: string) => void
  setSelected: (id: string | null) => void
  newScript: () => Promise<void>
  openScript: () => Promise<void>
  save: (saveAs?: boolean) => Promise<boolean>
  run: () => Promise<void>
  pauseOrResume: () => Promise<void>
  stop: () => Promise<void>
  probe: (stepId: string) => Promise<void>
  onProgress: (event: RunProgress) => void
  dismissBanner: () => void
  clearLogs: () => void
}

let bannerTimer = 0

function flash(message: string): void {
  window.clearTimeout(bannerTimer)
  useEditor.setState({ banner: message })
  bannerTimer = window.setTimeout(() => {
    if (useEditor.getState().banner === message) useEditor.setState({ banner: null })
  }, 5000)
}

function pushLog(status: string, message: string): void {
  useEditor.setState((state) => ({
    logs: [...state.logs, { id: crypto.randomUUID(), time: Date.now(), status, message }].slice(-400)
  }))
}

function deviceReady(state: EditorState): boolean {
  const device = state.devices.find((item) => item.serial === state.activeSerial)
  return Boolean(device && device.state === 'device' && state.runState === 'idle' && !state.busy)
}

function freeHandle(doc: ScriptDocument, sourceId: string): SourceHandle | null {
  const source = doc.nodes.find((node) => node.id === sourceId)
  if (!source) return null
  const used = new Set(doc.edges.filter((edge) => edge.source === sourceId).map((edge) => edge.sourceHandle ?? 'default'))
  if (source.type === 'ocrMatch') {
    const handles = [...source.expectedTexts.map((item) => item.id), 'false']
    return handles.find((handle) => !used.has(handle)) ?? null
  }
  if (isConditional(source.type)) {
    if (!used.has('true')) return 'true'
    if (!used.has('false')) return 'false'
    return null
  }
  return used.has('default') ? null : 'default'
}

function nextPosition(doc: ScriptDocument, selectedId: string | null): Point {
  const selected = doc.nodes.find((node) => node.id === selectedId)
  if (!selected) return { x: 80, y: 80 + doc.nodes.length * 28 }
  return {
    x: selected.position.x + 250,
    y: selected.position.y + (freeHandle(doc, selected.id) === 'false' ? 150 : 0)
  }
}

function autoEdge(doc: ScriptDocument, selectedId: string | null, target: string): FlowEdge | null {
  if (!selectedId) return null
  const handle = freeHandle(doc, selectedId)
  if (!handle) return null
  return { id: `edge-${crypto.randomUUID()}`, source: selectedId, target, sourceHandle: handle }
}

function mapPoint(point: Point, sx: number, sy: number): Point {
  return { x: Math.round(point.x * sx), y: Math.round(point.y * sy) }
}

export const useEditor = create<EditorState>((set, get) => ({
  document: createEmptyDocument(),
  scriptPath: null,
  selectedId: null,
  dirty: false,
  devices: [],
  activeSerial: null,
  screenSize: null,
  runState: 'idle',
  runningStepId: null,
  logs: [],
  banner: null,
  busy: null,
  refreshing: false,
  annotator: null,
  waitOpen: false,
  countBreakOpen: false,
  vision: { ready: false, modelLoading: false, message: '正在检查识别服务' },

  bootstrap: async () => {
    try {
      await window.api.script.ensure()
      const vision = await window.api.vision.status()
      set({ vision })
      await get().refreshDevices()
      const first = get().devices.find((device) => device.state === 'device')
      if (first && !get().activeSerial) await get().selectDevice(first.serial)
    } catch (error) {
      flash(errorMessage(error))
    }
  },

  refreshDevices: async (quiet = false) => {
    set({ refreshing: true })
    try {
      const devices = await window.api.adb.listDevices()
      const { activeSerial } = get()
      const current = devices.find((device) => device.serial === activeSerial)
      if (activeSerial && (!current || current.state !== 'device')) {
        await window.api.adb.setActive(null)
        set({ devices, activeSerial: null, screenSize: null, refreshing: false })
        flash('设备已断开或不可用')
        return
      }
      set({ devices, refreshing: false })
    } catch (error) {
      set({ refreshing: false })
      if (!quiet) flash(errorMessage(error))
    }
  },

  selectDevice: async (serial) => {
    if (!serial) {
      await window.api.adb.setActive(null)
      set({ activeSerial: null, screenSize: null })
      return
    }
    const device = get().devices.find((item) => item.serial === serial)
    if (!device || device.state !== 'device') {
      flash('该设备未就绪')
      return
    }
    await window.api.adb.setActive(serial)
    let screenSize: Size | null = null
    try {
      screenSize = await window.api.adb.wmSize()
    } catch {
      screenSize = null
    }
    set({ activeSerial: serial, screenSize })
  },

  beginCreate: async (type) => {
    if (!deviceReady(get())) {
      flash(get().runState === 'idle' ? '请先连接可用的 ADB 设备' : '脚本运行中，暂时不能添加步骤')
      return
    }
    if (type === 'wait') {
      set({ waitOpen: true })
      return
    }
    if (type === 'countBreak') {
      set({ countBreakOpen: true })
      return
    }
    if (type === 'scriptCall') {
      await get().addScriptCall()
      return
    }
    const stepId = `step-${crypto.randomUUID()}`
    set({ busy: '正在截取屏幕…' })
    try {
      const shot = await window.api.adb.screencap(stepId)
      const count = get().document.nodes.length + 1
      set({
        busy: null,
        annotator: {
          stepId,
          eventType: type,
          mode: 'create',
          dataUrl: shot.dataUrl,
          imageWidth: shot.width,
          imageHeight: shot.height,
          relativePath: shot.relativePath,
          preset: {
            name: defaultStepName(type, count),
            tapCount: DEFAULTS.tapCount,
            durationMs: type === 'longPress' ? DEFAULTS.longPressMs : DEFAULTS.swipeMs,
            expectedTexts: [{ text: '' }],
            matchMode: 'contains',
            threshold: DEFAULTS.threshold
          }
        }
      })
    } catch (error) {
      set({ busy: null })
      flash(errorMessage(error))
    }
  },

  beginReannotate: async (stepId) => {
    const step = get().document.nodes.find((node) => node.id === stepId)
    if (!step || step.type === 'wait' || step.type === 'countBreak' || step.type === 'scriptCall') return
    if (!deviceReady(get())) {
      flash('请先连接可用的 ADB 设备')
      return
    }
    if (step.type === 'imageMatch' && step.templatePath && !window.confirm('将覆盖已有模板图像，是否继续？')) return
    set({ busy: '正在截取屏幕…' })
    try {
      const shot = await window.api.adb.screencap(`${stepId}-edit`)
      set({
        busy: null,
        annotator: {
          stepId,
          eventType: step.type,
          mode: 'reannotate',
          dataUrl: shot.dataUrl,
          imageWidth: shot.width,
          imageHeight: shot.height,
          relativePath: shot.relativePath,
          preset: {
            name: step.name,
            tapCount: step.type === 'click' ? (step.tapCount ?? 1) : undefined,
            durationMs: step.type === 'longPress' || step.type === 'swipe' ? step.durationMs : undefined,
            expectedTexts: step.type === 'ocrMatch' ? step.expectedTexts : undefined,
            matchMode: step.type === 'ocrMatch' ? step.matchMode : undefined,
            threshold: step.type === 'imageMatch' ? step.threshold : undefined
          }
        }
      })
    } catch (error) {
      set({ busy: null })
      flash(errorMessage(error))
    }
  },

  confirmAnnotator: async (result) => {
    const session = get().annotator
    if (!session) return
    set({ busy: '正在保存标注…' })
    try {
      const shot = await window.api.assets.commitScreenshot({
        fromRelativePath: session.relativePath,
        stepId: session.stepId
      })
      let templatePath = ''
      if (session.eventType === 'imageMatch' && result.templateDataUrl) {
        const written = await window.api.assets.writeTemplate({
          stepId: session.stepId,
          dataUrl: result.templateDataUrl
        })
        templatePath = written.relativePath
      }
      const current = get().document
      const othersHaveCoords = current.nodes.some(
        (node) => node.type !== 'wait' && node.type !== 'countBreak' && node.type !== 'scriptCall' && node.id !== session.stepId
      )
      const viewport =
        !othersHaveCoords || !current.viewport.width || !current.viewport.height
          ? { width: session.imageWidth, height: session.imageHeight }
          : current.viewport
      const sx = viewport.width / session.imageWidth
      const sy = viewport.height / session.imageHeight
      const existing = current.nodes.find((node) => node.id === session.stepId)
      const position = existing?.position ?? nextPosition(current, get().selectedId)
      const base = {
        id: session.stepId,
        name: result.name.trim() || existing?.name || defaultStepName(session.eventType, current.nodes.length + 1),
        position,
        screenshotPath: shot.relativePath
      }
      let step: Step
      if (session.eventType === 'click') {
        if (!result.imagePoint) throw new Error('请在截图上选择点击位置')
        const next: ClickStep = {
          ...base,
          type: 'click',
          point: mapPoint(result.imagePoint, sx, sy),
          tapCount: Math.max(1, result.tapCount ?? 1)
        }
        step = next
      } else if (session.eventType === 'longPress') {
        if (!result.imagePoint) throw new Error('请在截图上选择长按位置')
        const next: LongPressStep = {
          ...base,
          type: 'longPress',
          point: mapPoint(result.imagePoint, sx, sy),
          durationMs: Math.max(1, result.durationMs ?? DEFAULTS.longPressMs)
        }
        step = next
      } else if (session.eventType === 'swipe') {
        if (!result.imageFrom || !result.imageTo) throw new Error('请在截图上选择滑动起点和终点')
        const next: SwipeStep = {
          ...base,
          type: 'swipe',
          from: mapPoint(result.imageFrom, sx, sy),
          to: mapPoint(result.imageTo, sx, sy),
          durationMs: Math.max(1, result.durationMs ?? DEFAULTS.swipeMs)
        }
        step = next
      } else if (session.eventType === 'ocrMatch') {
        if (!result.imageRegion) throw new Error('请框选识别区域')
        const next: OcrMatchStep = {
          ...base,
          type: 'ocrMatch',
          region: {
            x: Math.round(result.imageRegion.x * sx),
            y: Math.round(result.imageRegion.y * sy),
            w: Math.max(1, Math.round(result.imageRegion.w * sx)),
            h: Math.max(1, Math.round(result.imageRegion.h * sy))
          },
          matchMode: result.matchMode ?? 'contains',
          expectedTexts: (result.expectedTexts ?? [])
            .map((item) => ({ id: item.id || crypto.randomUUID(), text: item.text.trim() }))
            .filter((item) => item.text)
        }
        if (next.expectedTexts.length === 0) throw new Error('请至少填写一条文案')
        step = next
      } else {
        if (!result.imageRegion || !templatePath) throw new Error('请框选要比对的图像区域')
        const next: ImageMatchStep = {
          ...base,
          type: 'imageMatch',
          region: {
            x: Math.round(result.imageRegion.x * sx),
            y: Math.round(result.imageRegion.y * sy),
            w: Math.max(1, Math.round(result.imageRegion.w * sx)),
            h: Math.max(1, Math.round(result.imageRegion.h * sy))
          },
          templatePath,
          threshold: result.threshold ?? DEFAULTS.threshold
        }
        step = next
      }
      const edge = session.mode === 'create' ? autoEdge(current, get().selectedId, step.id) : null
      const nodes = existing ? current.nodes.map((node) => (node.id === step.id ? step : node)) : [...current.nodes, step]
      set({
        busy: null,
        annotator: null,
        dirty: true,
        selectedId: step.id,
        document: {
          ...current,
          viewport,
          meta: { ...current.meta, entryNodeId: current.meta.entryNodeId ?? step.id },
          nodes,
          edges: edge ? [...current.edges, edge] : current.edges
        }
      })
    } catch (error) {
      set({ busy: null })
      flash(errorMessage(error))
    }
  },

  cancelAnnotator: async () => {
    const session = get().annotator
    set({ annotator: null })
    if (!session) return
    try {
      await window.api.assets.remove([session.relativePath])
    } catch {
      // the runtime capture is disposable
    }
  },

  addWait: (durationMs) => {
    const doc = get().document
    const id = `step-${crypto.randomUUID()}`
    const step: WaitStep = {
      id,
      type: 'wait',
      name: defaultStepName('wait', doc.nodes.length + 1),
      position: nextPosition(doc, get().selectedId),
      durationMs: Math.max(0, durationMs)
    }
    const edge = autoEdge(doc, get().selectedId, id)
    set({
      dirty: true,
      selectedId: id,
      waitOpen: false,
      document: {
        ...doc,
        meta: { ...doc.meta, entryNodeId: doc.meta.entryNodeId ?? id },
        nodes: [...doc.nodes, step],
        edges: edge ? [...doc.edges, edge] : doc.edges
      }
    })
  },

  setWaitOpen: (open) => set({ waitOpen: open }),

  addCountBreak: (limit) => {
    const doc = get().document
    const id = `step-${crypto.randomUUID()}`
    const step: CountBreakStep = {
      id,
      type: 'countBreak',
      name: defaultStepName('countBreak', doc.nodes.length + 1),
      position: nextPosition(doc, get().selectedId),
      limit: Math.max(1, Math.round(limit))
    }
    const edge = autoEdge(doc, get().selectedId, id)
    set({
      dirty: true,
      selectedId: id,
      countBreakOpen: false,
      document: {
        ...doc,
        meta: { ...doc.meta, entryNodeId: doc.meta.entryNodeId ?? id },
        nodes: [...doc.nodes, step],
        edges: edge ? [...doc.edges, edge] : doc.edges
      }
    })
  },

  setCountBreakOpen: (open) => set({ countBreakOpen: open }),

  addScriptCall: async () => {
    try {
      const scriptPath = await window.api.script.pick()
      if (!scriptPath) return
      const doc = get().document
      const id = `step-${crypto.randomUUID()}`
      const step: ScriptCallStep = {
        id,
        type: 'scriptCall',
        name: defaultStepName('scriptCall', doc.nodes.length + 1),
        position: nextPosition(doc, get().selectedId),
        scriptPath
      }
      const edge = autoEdge(doc, get().selectedId, id)
      set({
        dirty: true,
        selectedId: id,
        document: {
          ...doc,
          meta: { ...doc.meta, entryNodeId: doc.meta.entryNodeId ?? id },
          nodes: [...doc.nodes, step],
          edges: edge ? [...doc.edges, edge] : doc.edges
        }
      })
    } catch (error) {
      flash(errorMessage(error))
    }
  },

  replaceScriptCall: async (id) => {
    try {
      const scriptPath = await window.api.script.pick()
      if (!scriptPath) return
      get().updateStep(id, { scriptPath })
    } catch (error) {
      flash(errorMessage(error))
    }
  },

  setOcrTexts: (id, texts) => {
    const handles = new Set([...texts.map((item) => item.id), 'false'])
    set((state) => ({
      dirty: true,
      document: {
        ...state.document,
        nodes: state.document.nodes.map((node) => (node.id === id && node.type === 'ocrMatch' ? { ...node, expectedTexts: texts } : node)),
        edges: state.document.edges.filter((edge) => edge.source !== id || !edge.sourceHandle || handles.has(edge.sourceHandle))
      }
    }))
  },

  updateStep: (id, patch) => {
    set((state) => ({
      dirty: true,
      document: {
        ...state.document,
        nodes: state.document.nodes.map((node) => (node.id === id ? ({ ...node, ...patch } as Step) : node))
      }
    }))
  },

  updateNodePosition: (id, position) => {
    set((state) => ({
      dirty: true,
      document: {
        ...state.document,
        nodes: state.document.nodes.map((node) => (node.id === id ? { ...node, position } : node))
      }
    }))
  },

  removeNode: async (id) => {
    const step = get().document.nodes.find((node) => node.id === id)
    if (!step || get().runState !== 'idle') return
    const paths = [step.screenshotPath, step.type === 'imageMatch' ? step.templatePath : undefined].filter(
      (item): item is string => Boolean(item)
    )
    set((state) => ({
      dirty: true,
      selectedId: state.selectedId === id ? null : state.selectedId,
      document: {
        ...state.document,
        meta: {
          ...state.document.meta,
          entryNodeId: state.document.meta.entryNodeId === id ? undefined : state.document.meta.entryNodeId
        },
        nodes: state.document.nodes.filter((node) => node.id !== id),
        edges: state.document.edges.filter((edge) => edge.source !== id && edge.target !== id)
      }
    }))
    if (paths.length) {
      try {
        await window.api.assets.remove(paths)
      } catch {
        // leftover files can be removed with the project folder
      }
    }
  },

  removeEdge: (id) => {
    if (get().runState !== 'idle') return
    set((state) => ({
      dirty: true,
      document: { ...state.document, edges: state.document.edges.filter((edge) => edge.id !== id) }
    }))
  },

  connect: (connection) => {
    if (get().runState !== 'idle' || !connection.source || !connection.target || connection.source === connection.target) return
    const handle = (connection.sourceHandle ?? 'default') as SourceHandle
    set((state) => ({
      dirty: true,
      document: {
        ...state.document,
        edges: [
          ...state.document.edges.filter((edge) => !(edge.source === connection.source && (edge.sourceHandle ?? 'default') === handle)),
          { id: `edge-${crypto.randomUUID()}`, source: connection.source, target: connection.target, sourceHandle: handle }
        ]
      }
    }))
  },

  setEntry: (id) => {
    set((state) => ({
      dirty: true,
      document: { ...state.document, meta: { ...state.document.meta, entryNodeId: id } }
    }))
  },

  setScriptName: (name) => {
    set((state) => ({
      dirty: true,
      document: { ...state.document, meta: { ...state.document.meta, name } }
    }))
  },

  setSelected: (id) => set({ selectedId: id }),

  newScript: async () => {
    if (get().runState !== 'idle') return
    if (get().dirty && !window.confirm('当前脚本尚未保存，确定新建？')) return
    await window.api.script.create()
    set({
      document: createEmptyDocument(),
      scriptPath: null,
      selectedId: null,
      dirty: false,
      logs: []
    })
  },

  openScript: async () => {
    if (get().runState !== 'idle') return
    if (get().dirty && !window.confirm('当前脚本尚未保存，确定打开其他脚本？')) return
    const loaded = await window.api.script.load()
    if (!loaded) return
    set({
      document: loaded.document,
      scriptPath: loaded.path,
      selectedId: null,
      dirty: false,
      logs: []
    })
  },

  save: async (saveAs = false) => {
    try {
      const saved = await window.api.script.save({ document: get().document, saveAs })
      if (!saved) return false
      set({ scriptPath: saved.path, dirty: false })
      return true
    } catch (error) {
      flash(errorMessage(error))
      return false
    }
  },

  run: async () => {
    if (get().runState !== 'idle') return
    if (!deviceReady({ ...get(), runState: 'idle', busy: null })) {
      flash('请先连接可用的 ADB 设备')
      return
    }
    set({ runState: 'running', runningStepId: null })
    try {
      await window.api.script.run(get().document)
    } catch (error) {
      flash(errorMessage(error))
      set({ runState: 'idle', runningStepId: null })
    }
  },

  pauseOrResume: async () => {
    if (get().runState === 'running') await window.api.script.pause()
    else if (get().runState === 'paused') await window.api.script.resume()
  },

  stop: async () => {
    await window.api.script.stop()
  },

  probe: async (stepId) => {
    if (!deviceReady(get())) {
      flash('请先连接可用的 ADB 设备')
      return
    }
    set({ busy: '正在识别…' })
    try {
      const message = await window.api.script.probe(get().document, stepId)
      pushLog('branch', message)
      set({ busy: null })
    } catch (error) {
      set({ busy: null })
      flash(errorMessage(error))
    }
  },

  onProgress: (event) => {
    if (event.status === 'start') set({ runState: 'running', runningStepId: event.stepId })
    if (event.status === 'paused') set({ runState: 'paused' })
    if (event.status === 'resumed') set({ runState: 'running' })
    if (event.status === 'done' || event.status === 'error' || event.status === 'stopped') {
      set({ runState: 'idle', runningStepId: null })
    }
    pushLog(event.status, event.message)
  },

  dismissBanner: () => set({ banner: null }),
  clearLogs: () => set({ logs: [] })
}))
