import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { parseScriptDocument, type ScriptDocument } from '@game-helper/shared'

export class ProjectStore {
  private currentDir = ''
  scriptPath: string | null = null

  constructor(private readonly userData: string) {}

  get dir(): string {
    return this.currentDir
  }

  async ensure(): Promise<void> {
    if (this.currentDir) {
      await this.ensureDirs(this.currentDir)
      return
    }
    this.currentDir = join(this.userData, 'workspace')
    this.scriptPath = null
    await this.ensureDirs(this.currentDir)
  }

  async resetWorkspace(): Promise<void> {
    const dir = join(this.userData, 'workspace')
    await rm(dir, { recursive: true, force: true })
    await this.ensureDirs(dir)
    this.currentDir = dir
    this.scriptPath = null
  }

  async ensureDirs(dir: string): Promise<void> {
    await mkdir(join(dir, 'assets', 'screenshots'), { recursive: true })
    await mkdir(join(dir, 'assets', 'templates'), { recursive: true })
    await mkdir(join(dir, 'assets', 'runtime'), { recursive: true })
  }

  resolve(relativePath: string): string {
    return this.resolveIn(this.currentDir, relativePath)
  }

  resolveIn(baseDir: string, relativePath: string): string {
    const parts = relativePath.replaceAll('\\', '/').split('/').filter(Boolean)
    if (parts.length === 0 || parts.some((part) => part === '..')) throw new Error('非法资源路径')
    const absolute = resolve(baseDir, ...parts)
    const back = relative(baseDir, absolute)
    if (back.startsWith('..') || back.startsWith('/') || /^[A-Za-z]:/.test(back)) throw new Error('非法资源路径')
    return absolute
  }

  resolveScript(baseDir: string, scriptPath: string): string {
    const parts = scriptPath.replaceAll('\\', '/').split('/').filter((part) => part && part !== '.')
    if (parts.length === 0) throw new Error('未选择脚本')
    const absolute = resolve(baseDir, ...parts)
    if (!absolute.toLowerCase().endsWith('.adbflow')) throw new Error('只能引用 .adbflow 脚本')
    return absolute
  }

  async pickScript(win: BrowserWindow): Promise<string | null> {
    if (!this.scriptPath) throw new Error('请先保存当前脚本')
    const result = await dialog.showOpenDialog(win, {
      title: '选择要引用的脚本',
      filters: [{ name: 'ADB Flow', extensions: ['adbflow'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const picked = resolve(result.filePaths[0])
    return relative(dirname(this.scriptPath), picked).split('\\').join('/')
  }

  runtimeCapture(captureId: string): { absolutePath: string; relativePath: string } {
    const safe = captureId.replace(/[^\w.-]/g, '')
    if (!safe) throw new Error('截图编号无效')
    const relativePath = `assets/runtime/${safe}.png`
    return { absolutePath: this.resolve(relativePath), relativePath }
  }

  async commitScreenshot(fromRelativePath: string, stepId: string): Promise<string> {
    const safeId = stepId.replace(/[^\w.-]/g, '')
    if (!safeId) throw new Error('步骤编号无效')
    const relativePath = `assets/screenshots/${safeId}.png`
    const from = this.resolve(fromRelativePath)
    const to = this.resolve(relativePath)
    await mkdir(dirname(to), { recursive: true })
    await cp(from, to)
    if (resolve(from) !== resolve(to)) await rm(from, { force: true })
    return relativePath
  }

  async writeTemplate(stepId: string, dataUrl: string): Promise<string> {
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl)
    if (!match) throw new Error('模板图像格式无效')
    const safeId = stepId.replace(/[^\w.-]/g, '')
    if (!safeId) throw new Error('步骤编号无效')
    const relativePath = `assets/templates/${safeId}.png`
    const absolute = this.resolve(relativePath)
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, Buffer.from(match[1], 'base64'))
    return relativePath
  }

  async readDataUrl(relativePath: string): Promise<string> {
    const buffer = await readFile(this.resolve(relativePath))
    return `data:image/png;base64,${buffer.toString('base64')}`
  }

  async remove(relativePaths: string[]): Promise<void> {
    for (const relativePath of relativePaths) {
      if (!relativePath) continue
      await rm(this.resolve(relativePath), { force: true })
    }
  }

  async save(document: ScriptDocument, saveAs: boolean, win: BrowserWindow): Promise<{ path: string } | null> {
    let target = !saveAs ? this.scriptPath : null
    if (!target) {
      const result = await dialog.showSaveDialog(win, {
        title: '保存脚本',
        defaultPath: join(this.currentDir, `${sanitizeName(document.meta.name)}.adbflow`),
        filters: [{ name: 'ADB Flow', extensions: ['adbflow'] }]
      })
      if (result.canceled || !result.filePath) return null
      target = result.filePath.endsWith('.adbflow') ? result.filePath : `${result.filePath}.adbflow`
    }
    const destDir = dirname(target)
    await this.ensureDirs(destDir)
    if (resolve(destDir) !== resolve(this.currentDir)) {
      await cp(join(this.currentDir, 'assets'), join(destDir, 'assets'), { recursive: true, force: true })
      this.currentDir = destDir
    }
    this.scriptPath = target
    await writeFile(target, JSON.stringify(document, null, 2), 'utf8')
    return { path: target }
  }

  async load(win: BrowserWindow): Promise<{ path: string; document: ScriptDocument } | null> {
    const result = await dialog.showOpenDialog(win, {
      title: '打开脚本',
      filters: [{ name: 'ADB Flow', extensions: ['adbflow'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const filePath = result.filePaths[0]
    const raw = await readFile(filePath, 'utf8')
    const document = parseScriptDocument(JSON.parse(raw))
    this.scriptPath = filePath
    this.currentDir = dirname(filePath)
    await this.ensureDirs(this.currentDir)
    return { path: filePath, document }
  }
}

function sanitizeName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*]/g, ' ').trim()
  return cleaned || '未命名脚本'
}
