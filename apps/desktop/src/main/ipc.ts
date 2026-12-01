import { readFile } from 'node:fs/promises'
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel, type ScriptDocument } from '@game-helper/shared'
import type { AdbService } from './adb-service'
import type { ProjectStore } from './project-store'
import type { ScriptRunner } from './script-runner'
import type { VisionClient } from './vision-client'

export interface MainContext {
  adb: AdbService
  projects: ProjectStore
  runner: ScriptRunner
  vision: VisionClient
  getWindow: () => BrowserWindow | null
  setDirty: (dirty: boolean) => void
  requestClose: () => void
}

export function registerIpc(context: MainContext): void {
  const { adb, projects, runner, vision } = context

  handle(IpcChannel.adbListDevices, () => adb.listDevices())
  handle(IpcChannel.adbSetActive, (_event, serial: string | null) => {
    adb.serial = serial
  })
  handle(IpcChannel.adbWmSize, () => adb.wmSize())
  handle(IpcChannel.adbScreencap, async (_event, captureId: string) => {
    await projects.ensure()
    const capture = projects.runtimeCapture(captureId)
    const size = await adb.captureTo(capture.absolutePath)
    const buffer = await readFile(capture.absolutePath)
    return {
      relativePath: capture.relativePath,
      width: size.width,
      height: size.height,
      dataUrl: `data:image/png;base64,${buffer.toString('base64')}`
    }
  })

  handle(IpcChannel.scriptEnsure, async () => {
    await projects.ensure()
    return { projectDir: projects.dir, scriptPath: projects.scriptPath }
  })
  handle(IpcChannel.scriptNew, () => projects.resetWorkspace())
  handle(IpcChannel.scriptSave, async (event, payload: { document: ScriptDocument; saveAs?: boolean }) => {
    const win = context.getWindow()
    if (!win) return null
    return projects.save(withDeviceHint(payload.document, adb.serial), Boolean(payload.saveAs), win)
  })
  handle(IpcChannel.scriptLoad, async () => {
    const win = context.getWindow()
    if (!win) return null
    return projects.load(win)
  })
  handle(IpcChannel.scriptRun, (event, document: ScriptDocument) => {
    const win = context.getWindow()
    if (!win) throw new Error('窗口不可用')
    return runner.run(document, (progress) => {
      if (!win.isDestroyed()) win.webContents.send(IpcChannel.scriptRunProgress, progress)
    })
  })
  handle(IpcChannel.scriptStop, () => runner.stop())
  handle(IpcChannel.scriptPause, () => runner.pause())
  handle(IpcChannel.scriptResume, () => runner.resume())
  handle(IpcChannel.scriptProbe, (_event, document: ScriptDocument, stepId: string) => runner.probe(document, stepId))
  handle(IpcChannel.scriptPick, async () => {
    const win = context.getWindow()
    if (!win) return null
    return projects.pickScript(win)
  })

  ipcMain.on(IpcChannel.scriptSetDirty, (_event, dirty: boolean) => {
    context.setDirty(Boolean(dirty))
  })
  ipcMain.on(IpcChannel.appCloseNow, () => {
    context.requestClose()
  })

  handle(IpcChannel.visionStatus, () => vision.status)

  handle(IpcChannel.assetsWriteTemplate, (_event, payload: { stepId: string; dataUrl: string }) =>
    projects.writeTemplate(payload.stepId, payload.dataUrl).then((relativePath) => ({ relativePath }))
  )
  handle(IpcChannel.assetsCommitScreenshot, (_event, payload: { fromRelativePath: string; stepId: string }) =>
    projects.commitScreenshot(payload.fromRelativePath, payload.stepId).then((relativePath) => ({ relativePath }))
  )
  handle(IpcChannel.assetsRemove, (_event, relativePaths: string[]) => projects.remove(relativePaths))
  handle(IpcChannel.assetsRead, (_event, relativePath: string) => projects.readDataUrl(relativePath))
}

function withDeviceHint(document: ScriptDocument, serial: string | null): ScriptDocument {
  if (!serial) return document
  return { ...document, meta: { ...document.meta, deviceHint: serial } }
}

function handle(channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await fn(event, ...args)
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error))
    }
  })
}
