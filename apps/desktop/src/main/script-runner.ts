import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  findEntryNodeId,
  isConditional,
  matchText,
  parseScriptDocument,
  scaleBetween,
  scalePoint,
  scaleRegion,
  type RunProgress,
  type ScriptDocument,
  type SourceHandle,
  type Step
} from '@game-helper/shared'
import type { AdbService } from './adb-service'
import type { ProjectStore } from './project-store'
import type { VisionClient } from './vision-client'

export class ScriptRunner {
  private state: 'idle' | 'running' | 'paused' = 'idle'
  private abort = new AbortController()
  private pauseWaiters: Array<() => void> = []
  private emit: ((event: RunProgress) => void) | null = null
  private currentStepId: string | null = null

  constructor(
    private readonly adb: AdbService,
    private readonly vision: VisionClient,
    private readonly projects: ProjectStore
  ) {}

  pause(): void {
    if (this.state !== 'running') return
    this.state = 'paused'
    this.emit?.({
      stepId: this.currentStepId,
      status: 'paused',
      message: '将在当前步骤结束后暂停'
    })
  }

  resume(): void {
    if (this.state !== 'paused') return
    this.state = 'running'
    const waiters = this.pauseWaiters
    this.pauseWaiters = []
    for (const waiter of waiters) waiter()
    this.emit?.({ stepId: this.currentStepId, status: 'resumed', message: '继续运行' })
  }

  stop(): void {
    if (this.state === 'idle') return
    this.abort.abort()
    this.state = 'running'
    const waiters = this.pauseWaiters
    this.pauseWaiters = []
    for (const waiter of waiters) waiter()
  }

  async run(document: ScriptDocument, emit: (event: RunProgress) => void): Promise<void> {
    if (this.state !== 'idle') throw new Error('脚本正在运行')
    this.abort = new AbortController()
    this.emit = emit
    this.state = 'running'
    try {
      await this.execute(document, this.projects.dir)
      emit({ stepId: null, status: 'done', message: '脚本执行完成' })
    } catch (error) {
      if (error instanceof CountLimitReached) {
        emit({ stepId: this.currentStepId, status: 'done', message: error.message })
      } else {
        const aborted = isAbort(error)
        emit({
          stepId: this.currentStepId,
          status: aborted ? 'stopped' : 'error',
          message: aborted ? '已停止' : error instanceof Error ? error.message : String(error)
        })
      }
    } finally {
      this.state = 'idle'
      this.currentStepId = null
      this.emit = null
    }
  }

  async probe(document: ScriptDocument, stepId: string): Promise<string> {
    const step = document.nodes.find((node) => node.id === stepId)
    if (!step) throw new Error('步骤不存在')
    if (step.type !== 'ocrMatch' && step.type !== 'imageMatch') throw new Error('该步骤不支持识别测试')
    await this.ensureDevice()
    const shot = await this.captureRuntime('probe', this.projects.dir)
    const { sx, sy } = scaleBetween(document.viewport, shot)
    if (step.type === 'ocrMatch') {
      this.ensureVision()
      const region = scaleRegion(step.region, sx, sy)
      const result = await this.vision.ocr(shot.path, region)
      const matched = step.expectedTexts.find((item) => item.text.trim() && matchText(result.text, step.matchMode, item.text))
      return `识别文本：${result.text || '（空）'}；匹配结果：${matched ? matched.text : '否'}`
    }
    if (!step.templatePath) throw new Error('未设置模板图像')
    const region = scaleRegion(step.region, sx, sy)
    const score = await this.vision.similarity(shot.path, this.projects.resolveIn(this.projects.dir, step.templatePath), region)
    return `相似度 ${score.score.toFixed(3)}，阈值 ${step.threshold}，结果：${score.score >= step.threshold ? '是' : '否'}`
  }

  private async execute(document: ScriptDocument, scriptDir: string): Promise<void> {
    await this.ensureDevice()
    const counts = new Map<string, number>()
    let current: string | null = findEntryNodeId(document)
    while (current) {
      await this.checkpoint()
      const step = document.nodes.find((node) => node.id === current)
      if (!step) throw new Error('节点不存在')
      this.currentStepId = step.id
      this.emit?.({ stepId: step.id, status: 'start', message: `开始：${step.name}` })
      const handle = await this.execStep(document, step, counts, scriptDir)
      const nextEdges = document.edges.filter(
        (edge) => edge.source === step.id && (edge.sourceHandle ?? 'default') === handle
      )
      if (isConditional(step.type) && nextEdges.length === 0) {
        throw new Error(`步骤「${step.name}」缺少「${branchName(step, handle)}」分支`)
      }
      current = nextEdges[0]?.target ?? null
    }
  }

  private async execStep(
    document: ScriptDocument,
    step: Step,
    counts: Map<string, number>,
    scriptDir: string
  ): Promise<SourceHandle> {
    const signal = this.abort.signal
    const screen = await this.adb.wmSize()
    const input = scaleBetween(document.viewport, screen)
    switch (step.type) {
      case 'click': {
        const point = scalePoint(step.point, input.sx, input.sy)
        const taps = Math.max(1, step.tapCount ?? 1)
        for (let index = 0; index < taps; index += 1) {
          if (signal.aborted) throw abortError()
          await this.adb.tap(point.x, point.y)
          if (index < taps - 1) await sleep(80, signal)
        }
        this.emit?.({
          stepId: step.id,
          status: 'success',
          message: `点击 (${point.x}, ${point.y})${taps > 1 ? ` ×${taps}` : ''}`
        })
        return 'default'
      }
      case 'longPress': {
        const point = scalePoint(step.point, input.sx, input.sy)
        await this.adb.swipe(point.x, point.y, point.x, point.y, step.durationMs)
        this.emit?.({
          stepId: step.id,
          status: 'success',
          message: `长按 (${point.x}, ${point.y}) ${step.durationMs}ms`
        })
        return 'default'
      }
      case 'swipe': {
        const from = scalePoint(step.from, input.sx, input.sy)
        const to = scalePoint(step.to, input.sx, input.sy)
        await this.adb.swipe(from.x, from.y, to.x, to.y, step.durationMs)
        this.emit?.({
          stepId: step.id,
          status: 'success',
          message: `滑动 (${from.x}, ${from.y}) → (${to.x}, ${to.y})`
        })
        return 'default'
      }
      case 'wait': {
        await sleep(Math.max(0, step.durationMs), signal)
        this.emit?.({ stepId: step.id, status: 'success', message: `等待 ${step.durationMs}ms` })
        return 'default'
      }
      case 'countBreak': {
        const limit = Math.max(1, Math.round(step.limit))
        const count = (counts.get(step.id) ?? 0) + 1
        counts.set(step.id, count)
        if (count >= limit) throw new CountLimitReached(`计数中断：已到达第 ${count} 次，停止脚本`)
        this.emit?.({ stepId: step.id, status: 'success', message: `计数 ${count}/${limit}` })
        return 'default'
      }
      case 'ocrMatch': {
        this.ensureVision()
        const shot = await this.captureRuntime(step.id, scriptDir)
        const scale = scaleBetween(document.viewport, shot)
        const region = scaleRegion(step.region, scale.sx, scale.sy)
        const result = await this.vision.ocr(shot.path, region)
        const matched = step.expectedTexts.find((item) => item.text.trim() && matchText(result.text, step.matchMode, item.text))
        const handle: SourceHandle = matched ? matched.id : 'false'
        this.emit?.({
          stepId: step.id,
          status: 'branch',
          message: `文字识别走「${matched ? matched.text : '否'}」分支：${result.text || '（空）'}`,
          detail: { text: result.text, matched: Boolean(matched) }
        })
        return handle
      }
      case 'imageMatch': {
        if (!step.templatePath) throw new Error('未设置模板图像')
        const shot = await this.captureRuntime(step.id, scriptDir)
        const scale = scaleBetween(document.viewport, shot)
        const region = scaleRegion(step.region, scale.sx, scale.sy)
        const score = await this.vision.similarity(shot.path, this.projects.resolveIn(scriptDir, step.templatePath), region)
        const matched = score.score >= step.threshold
        const handle: SourceHandle = matched ? 'true' : 'false'
        this.emit?.({
          stepId: step.id,
          status: 'branch',
          message: `图像相似度 ${score.score.toFixed(3)}，走「${matched ? '是' : '否'}」分支`,
          detail: { score: score.score, threshold: step.threshold, matched }
        })
        return handle
      }
      case 'scriptCall':
        return this.runCalledScript(step, scriptDir)
    }
  }

  private async runCalledScript(step: Extract<Step, { type: 'scriptCall' }>, scriptDir: string): Promise<SourceHandle> {
    if (!step.scriptPath.trim()) throw new Error('未选择脚本')
    const childFile = this.projects.resolveScript(scriptDir, step.scriptPath)
    const child = parseScriptDocument(JSON.parse(await readFile(childFile, 'utf8')))
    const childDir = dirname(childFile)
    await this.projects.ensureDirs(childDir)
    const parentEmit = this.emit
    const parentStepId = step.id
    this.emit = (event) => {
      this.currentStepId = parentStepId
      parentEmit?.({
        ...event,
        stepId: parentStepId,
        message: `[${child.meta.name}] ${event.message}`
      })
    }
    try {
      await this.execute(child, childDir)
    } catch (error) {
      if (!(error instanceof CountLimitReached)) throw error
      this.emit?.({ stepId: parentStepId, status: 'success', message: error.message })
    } finally {
      this.emit = parentEmit
      this.currentStepId = parentStepId
    }
    this.emit?.({ stepId: step.id, status: 'success', message: `子脚本「${child.meta.name}」已结束` })
    return 'default'
  }

  private async captureRuntime(tag: string, scriptDir: string): Promise<{ path: string; width: number; height: number }> {
    const safe = `${tag}-${Date.now()}`.replace(/[^\w.-]/g, '')
    const absolutePath = this.projects.resolveIn(scriptDir, `assets/runtime/${safe}.png`)
    const size = await this.adb.captureTo(absolutePath)
    return { path: absolutePath, ...size }
  }

  private async ensureDevice(): Promise<void> {
    if (!this.adb.serial) throw new Error('请先选择一台设备')
    const devices = await this.adb.listDevices()
    const current = devices.find((device) => device.serial === this.adb.serial)
    if (!current || current.state !== 'device') throw new Error('设备已断开或不可用')
  }

  private ensureVision(): void {
    if (!this.vision.status.ready) {
      throw new Error(this.vision.status.error || this.vision.status.message || '文字识别服务未就绪')
    }
  }

  private async checkpoint(): Promise<void> {
    if (this.abort.signal.aborted) throw abortError()
    while (this.state === 'paused') {
      await new Promise<void>((resolve) => this.pauseWaiters.push(resolve))
      if (this.abort.signal.aborted) throw abortError()
    }
  }
}

class CountLimitReached extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CountLimitReached'
  }
}

function branchName(step: Step, handle: string): string {
  if (step.type === 'ocrMatch') {
    if (handle === 'false') return '否'
    return step.expectedTexts.find((item) => item.id === handle)?.text || handle
  }
  if (handle === 'true') return '是'
  if (handle === 'false') return '否'
  return handle
}

function abortError(): Error {
  const error = new Error('已停止')
  error.name = 'AbortError'
  return error
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
