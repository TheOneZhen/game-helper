import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannel, type DesktopApi, type RunProgress, type VisionStatus } from '@game-helper/shared'

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => handler(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: DesktopApi = {
  adb: {
    listDevices: () => ipcRenderer.invoke(IpcChannel.adbListDevices),
    setActive: (serial) => ipcRenderer.invoke(IpcChannel.adbSetActive, serial),
    screencap: (captureId) => ipcRenderer.invoke(IpcChannel.adbScreencap, captureId),
    wmSize: () => ipcRenderer.invoke(IpcChannel.adbWmSize)
  },
  script: {
    ensure: () => ipcRenderer.invoke(IpcChannel.scriptEnsure),
    create: () => ipcRenderer.invoke(IpcChannel.scriptNew),
    save: (payload) => ipcRenderer.invoke(IpcChannel.scriptSave, payload),
    load: () => ipcRenderer.invoke(IpcChannel.scriptLoad),
    run: (document) => ipcRenderer.invoke(IpcChannel.scriptRun, document),
    stop: () => ipcRenderer.invoke(IpcChannel.scriptStop),
    pause: () => ipcRenderer.invoke(IpcChannel.scriptPause),
    resume: () => ipcRenderer.invoke(IpcChannel.scriptResume),
    setDirty: (dirty) => ipcRenderer.send(IpcChannel.scriptSetDirty, dirty),
    probe: (document, stepId) => ipcRenderer.invoke(IpcChannel.scriptProbe, document, stepId),
    pick: () => ipcRenderer.invoke(IpcChannel.scriptPick),
    onProgress: (handler) => subscribe<RunProgress>(IpcChannel.scriptRunProgress, handler)
  },
  vision: {
    status: () => ipcRenderer.invoke(IpcChannel.visionStatus),
    onStatus: (handler) => subscribe<VisionStatus>(IpcChannel.visionStatus, handler)
  },
  assets: {
    writeTemplate: (payload) => ipcRenderer.invoke(IpcChannel.assetsWriteTemplate, payload),
    commitScreenshot: (payload) => ipcRenderer.invoke(IpcChannel.assetsCommitScreenshot, payload),
    remove: (relativePaths) => ipcRenderer.invoke(IpcChannel.assetsRemove, relativePaths),
    read: (relativePath) => ipcRenderer.invoke(IpcChannel.assetsRead, relativePath)
  },
  app: {
    onRequestSaveAndClose: (handler) => subscribe<void>(IpcChannel.appRequestSaveAndClose, () => handler()),
    closeNow: () => ipcRenderer.send(IpcChannel.appCloseNow)
  }
}

contextBridge.exposeInMainWorld('api', api)
