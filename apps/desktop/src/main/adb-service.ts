import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { DeviceInfo, Size } from '@game-helper/shared'

interface PngImage {
  buffer: Buffer
  width: number
  height: number
}

export class AdbService {
  serial: string | null = null
  private ready: Promise<void> = Promise.resolve()

  /** 释放被其他调试工具占用的 adb server，再启动本进程使用的 server。 */
  async start(): Promise<void> {
    this.ready = this.restartAdbServer()
    try {
      await this.ready
    } catch (error) {
      this.ready = Promise.resolve()
      throw error
    }
  }

  private adbPath(): string {
    const candidates = [
      join(process.resourcesPath, 'adb.exe'),
      join(app.getAppPath(), 'adb.exe'),
      join(process.cwd(), 'adb.exe'),
      join(__dirname, '../../adb.exe')
    ]
    const found = candidates.find((path) => existsSync(path))
    if (!found) throw new Error('找不到内置的 adb.exe')
    return found
  }

  private async restartAdbServer(): Promise<void> {
    try {
      await this.run(['kill-server'], 30000, false)
    } catch {
      // 没有正在运行的 server 时 kill-server 也会失败，继续启动即可。
    }
    await this.run(['start-server'], 30000, false)
  }

  private run(args: string[], timeoutMs = 30000, waitUntilReady = true): Promise<Buffer> {
    const execute = (): Promise<Buffer> =>
      new Promise((resolve, reject) => {
        const child = spawn(this.adbPath(), args, { windowsHide: true })
        const stdout: Buffer[] = []
        const stderr: Buffer[] = []
        const timer = setTimeout(() => {
          child.kill()
          reject(new Error('adb 命令超时'))
        }, timeoutMs)
        child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
        child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
        child.on('error', (error: NodeJS.ErrnoException) => {
          clearTimeout(timer)
          if (error.code === 'ENOENT') {
            reject(new Error('找不到内置的 adb.exe'))
            return
          }
          reject(error)
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          const out = Buffer.concat(stdout)
          if (code !== 0) {
            const message = Buffer.concat(stderr).toString('utf8').trim() || out.toString('utf8').trim()
            reject(new Error(message || `adb 退出码 ${code}`))
            return
          }
          resolve(out)
        })
      })
    return waitUntilReady ? this.ready.then(execute) : execute()
  }

  private requireSerial(): string {
    if (!this.serial) throw new Error('请先选择一台设备')
    return this.serial
  }

  async listDevices(): Promise<DeviceInfo[]> {
    const text = (await this.run(['devices', '-l'])).toString('utf8')
    const devices: DeviceInfo[] = []
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('List of devices')) continue
      const match = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(trimmed)
      if (!match) continue
      const info: DeviceInfo = { serial: match[1], state: match[2] }
      const rest = match[3] ?? ''
      const model = /(?:^|\s)model:(\S+)/.exec(rest)
      const product = /(?:^|\s)product:(\S+)/.exec(rest)
      const device = /(?:^|\s)device:(\S+)/.exec(rest)
      if (model) info.model = model[1]
      if (product) info.product = product[1]
      if (device) info.device = device[1]
      devices.push(info)
    }
    await Promise.all(
      devices.map(async (device) => {
        if (device.state !== 'device') return
        try {
          const model = (await this.run(['-s', device.serial, 'shell', 'getprop', 'ro.product.model'])).toString('utf8').trim()
          if (model) device.model = model
        } catch {
          // keep the model parsed from `adb devices -l`
        }
      })
    )
    return devices
  }

  async wmSize(): Promise<Size> {
    const text = (await this.run(['-s', this.requireSerial(), 'shell', 'wm', 'size'])).toString('utf8')
    const override = /Override size:\s*(\d+)x(\d+)/.exec(text)
    const physical = /Physical size:\s*(\d+)x(\d+)/.exec(text)
    const match = override ?? physical
    if (!match) throw new Error(`无法解析屏幕尺寸：${text.trim()}`)
    return { width: Number(match[1]), height: Number(match[2]) }
  }

  async captureTo(absolutePath: string): Promise<{ width: number; height: number }> {
    const raw = await this.run(['-s', this.requireSerial(), 'exec-out', 'screencap', '-p'], 20000)
    const png = decodePng(raw)
    await writeFile(absolutePath, png.buffer)
    return { width: png.width, height: png.height }
  }

  async tap(x: number, y: number): Promise<void> {
    await this.run(['-s', this.requireSerial(), 'shell', 'input', 'tap', String(x), String(y)])
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number): Promise<void> {
    await this.run([
      '-s',
      this.requireSerial(),
      'shell',
      'input',
      'swipe',
      String(x1),
      String(y1),
      String(x2),
      String(y2),
      String(Math.max(1, durationMs))
    ])
  }
}

function decodePng(buffer: Buffer): PngImage {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  const start = buffer.indexOf(signature)
  if (start < 0 || buffer.length < start + 24) throw new Error('截图不是有效的 PNG')
  const png = start === 0 ? buffer : buffer.subarray(start)
  return {
    buffer: png,
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20)
  }
}
