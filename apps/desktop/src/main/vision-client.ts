import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import type { OcrResponse, Region, SimilarityResponse, VisionStatus } from '@game-helper/shared'

export class VisionClient {
  private child: ChildProcess | null = null
  private port = 0
  private log = ''
  status: VisionStatus = {
    ready: false,
    modelLoading: false,
    message: '尚未启动识别服务'
  }

  constructor(private readonly getWindow: () => BrowserWindow | null) {}

  async start(): Promise<void> {
    const visionDir = findVisionDir()
    if (!visionDir) {
      this.setStatus({ ready: false, modelLoading: false, error: '找不到 services/vision', message: '未找到识别服务目录' })
      return
    }
    const node = findNode()
    if (!node || !visionInstalled(visionDir)) {
      this.setStatus({
        ready: false,
        modelLoading: false,
        error: node ? '未安装 vision 依赖' : '找不到 node',
        message: '请在项目根目录运行 npm install'
      })
      return
    }
    this.port = await freePort()
    this.log = ''
    this.child = spawn(node, [join(visionDir, 'server.js'), '--port', String(this.port)], {
      cwd: visionDir,
      windowsHide: true
    })
    this.child.on('error', (error) => {
      this.appendLog(Buffer.from(error.message))
      this.child = null
      this.setStatus({ ready: false, modelLoading: false, error: error.message, message: '识别服务启动失败' })
    })
    this.child.stdout?.on('data', (chunk: Buffer) => this.appendLog(chunk))
    this.child.stderr?.on('data', (chunk: Buffer) => this.appendLog(chunk))
    this.child.on('exit', (code) => {
      this.child = null
      this.setStatus({
        ready: false,
        modelLoading: false,
        port: this.port,
        error: this.status.ready ? null : this.log.trim() || `识别服务已退出（${code ?? 'unknown'}）`,
        message: this.status.ready ? '识别服务已停止' : '识别服务启动失败'
      })
    })
    this.setStatus({
      ready: false,
      modelLoading: true,
      port: this.port,
      message: '正在启动识别服务'
    })
    void this.poll()
  }

  stop(): void {
    const child = this.child
    this.child = null
    if (!child?.pid) return
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    } else {
      child.kill('SIGTERM')
    }
  }

  async ocr(imagePath: string, region?: Region): Promise<OcrResponse> {
    return this.post<OcrResponse>('/ocr', { imagePath, region })
  }

  async similarity(imagePath: string, templatePath: string, region?: Region): Promise<SimilarityResponse> {
    return this.post<SimilarityResponse>('/similarity', { imagePath, templatePath, region })
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    if (!this.port) throw new Error(this.status.message || '识别服务未启动')
    const response = await fetch(`http://127.0.0.1:${this.port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000)
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(extractDetail(text) || `识别服务返回 ${response.status}`)
    }
    return (await response.json()) as T
  }

  private async poll(): Promise<void> {
    while (this.child) {
      try {
        const response = await fetch(`http://127.0.0.1:${this.port}/health`, { signal: AbortSignal.timeout(2000) })
        if (response.ok) {
          const body = (await response.json()) as VisionStatus
          this.setStatus({ ...body, port: this.port })
          if (body.ready || body.error) return
        }
      } catch {
        // server is still booting
      }
      await delay(1000)
    }
  }

  private appendLog(chunk: Buffer): void {
    this.log = (this.log + chunk.toString('utf8')).slice(-8000)
  }

  private setStatus(status: VisionStatus): void {
    this.status = status
    const win = this.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('vision:status', status)
  }
}

function findVisionDir(): string | null {
  const candidates = [
    join(process.resourcesPath, 'vision'),
    join(process.cwd(), 'services', 'vision'),
    join(process.cwd(), '..', '..', 'services', 'vision'),
    join(app.getAppPath(), '..', '..', 'services', 'vision'),
    join(app.getAppPath(), 'services', 'vision')
  ]
  return candidates.find((dir) => existsSync(join(dir, 'server.js'))) ?? null
}

function visionInstalled(visionDir: string): boolean {
  const candidates = [
    join(visionDir, 'node_modules', 'tesseract.js'),
    join(visionDir, '..', '..', 'node_modules', 'tesseract.js')
  ]
  return candidates.some((dir) => existsSync(dir))
}

function findNode(): string | null {
  try {
    const command = process.platform === 'win32' ? 'where.exe' : 'which'
    const output = execFileSync(command, ['node'], { encoding: 'utf8', windowsHide: true })
    return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null
  } catch {
    return null
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extractDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { detail?: unknown }
    if (typeof parsed.detail === 'string') return parsed.detail
  } catch {
    // plain text
  }
  return text.trim()
}
