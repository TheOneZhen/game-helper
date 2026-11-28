import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu } from 'electron'
import { AdbService } from './adb-service'
import { registerIpc } from './ipc'
import { ProjectStore } from './project-store'
import { ScriptRunner } from './script-runner'
import { VisionClient } from './vision-client'
import { IpcChannel } from '@game-helper/shared'

let mainWindow: BrowserWindow | null = null
let forceClose = false
let dirty = false

const adb = new AdbService()
const projects = new ProjectStore(app.getPath('userData'))
const vision = new VisionClient(() => mainWindow)
const runner = new ScriptRunner(adb, vision, projects)

Menu.setApplicationMenu(null)

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    title: 'ADB 脚本编辑器',
    backgroundColor: '#121418',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('close', (event) => {
    if (forceClose || !dirty) return
    event.preventDefault()
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'question',
      buttons: ['取消', '不保存', '保存'],
      defaultId: 2,
      cancelId: 0,
      message: '脚本已修改，是否保存？'
    })
    if (choice === 1) {
      forceClose = true
      mainWindow?.close()
      return
    }
    if (choice === 2) mainWindow?.webContents.send(IpcChannel.appRequestSaveAndClose)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  await projects.ensure()
  try {
    await adb.start()
  } catch (error) {
    console.error('重启 adb server 失败', error)
  }
  registerIpc({
    adb,
    projects,
    runner,
    vision,
    getWindow: () => mainWindow,
    setDirty: (value) => {
      dirty = value
    },
    requestClose: () => {
      forceClose = true
      mainWindow?.close()
    }
  })
  createWindow()
  void vision.start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  runner.stop()
  vision.stop()
})
