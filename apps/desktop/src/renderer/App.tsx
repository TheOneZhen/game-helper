import { useEffect, useState } from 'react'
import { EVENT_LABEL, type EventType } from '@game-helper/shared'
import { Annotator } from './components/Annotator'
import { FlowCanvas } from './components/FlowCanvas'
import { LogPanel } from './components/LogPanel'
import { PropertyPanel } from './components/PropertyPanel'
import { KIND_COLOR } from './lib/format'
import { useEditor } from './store'

const TOOLS: EventType[] = ['click', 'longPress', 'swipe', 'wait', 'countBreak', 'scriptCall', 'ocrMatch', 'imageMatch']

export function App() {
  const document = useEditor((state) => state.document)
  const dirty = useEditor((state) => state.dirty)
  const devices = useEditor((state) => state.devices)
  const activeSerial = useEditor((state) => state.activeSerial)
  const screenSize = useEditor((state) => state.screenSize)
  const runState = useEditor((state) => state.runState)
  const vision = useEditor((state) => state.vision)
  const banner = useEditor((state) => state.banner)
  const busy = useEditor((state) => state.busy)
  const refreshing = useEditor((state) => state.refreshing)
  const waitOpen = useEditor((state) => state.waitOpen)
  const countBreakOpen = useEditor((state) => state.countBreakOpen)
  const scriptPath = useEditor((state) => state.scriptPath)

  useEffect(() => {
    void useEditor.getState().bootstrap()
    const offProgress = window.api.script.onProgress((event) => useEditor.getState().onProgress(event))
    const offVision = window.api.vision.onStatus((status) => useEditor.setState({ vision: status }))
    const offClose = window.api.app.onRequestSaveAndClose(() => {
      void (async () => {
        const ok = await useEditor.getState().save(false)
        if (ok) window.api.app.closeNow()
      })()
    })
    useEditor.getState().refreshDevices(true)

    return () => {
      offProgress()
      offVision()
      offClose()
    }
  }, [])

  useEffect(() => {
    window.api.script.setDirty(dirty)
  }, [dirty])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void useEditor.getState().save(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    documentTitle(document.meta.name, dirty)
  }, [document.meta.name, dirty])

  const online = devices.some((device) => device.serial === activeSerial && device.state === 'device')
  const idle = runState === 'idle'

  return (
    <div className="app">
      <header className="topbar">
        <input
          className="script-name"
          value={document.meta.name}
          aria-label="脚本名称"
          onChange={(event) => useEditor.getState().setScriptName(event.target.value)}
        />
        <select
          value={activeSerial ?? ''}
          aria-label="ADB 设备"
          onChange={(event) => void useEditor.getState().selectDevice(event.target.value || null)}
        >
          <option value="">未选择设备</option>
          {devices.map((device) => (
            <option key={device.serial} value={device.serial}>
              {device.serial} · {device.model || device.product || '未知型号'} ({device.state})
            </option>
          ))}
        </select>
        <button type="button" className="ghost" onClick={() => void useEditor.getState().refreshDevices()}>
          {refreshing ? '刷新中' : '刷新'}
        </button>
        <span className="muted screen-size">{screenSize ? `${screenSize.width} × ${screenSize.height}` : '无分辨率'}</span>
        <span className={`pill ${vision.ready ? 'ok' : vision.modelLoading ? 'busy' : 'bad'}`} title={vision.error || vision.message || ''}>
          {vision.ready ? 'OCR 就绪' : vision.modelLoading ? 'OCR 加载中' : 'OCR 未就绪'}
        </span>
        <div className="spacer" />
        <button type="button" className="ghost" disabled={!idle} onClick={() => void useEditor.getState().newScript()}>
          新建
        </button>
        <button type="button" className="ghost" disabled={!idle} onClick={() => void useEditor.getState().openScript()}>
          打开
        </button>
        <button type="button" disabled={!idle} onClick={() => void useEditor.getState().save(false)}>
          保存{dirty ? ' *' : ''}
        </button>
        <button type="button" disabled={!idle || !online} onClick={() => void useEditor.getState().run()}>
          运行
        </button>
        <button type="button" className="ghost" disabled={runState === 'idle'} onClick={() => void useEditor.getState().pauseOrResume()}>
          {runState === 'paused' ? '继续' : '暂停'}
        </button>
        <button type="button" className="danger" disabled={runState === 'idle'} onClick={() => void useEditor.getState().stop()}>
          停止
        </button>
      </header>
      {banner ? (
        <div className="banner">
          <span>{banner}</span>
          <button type="button" onClick={() => useEditor.getState().dismissBanner()}>
            关闭
          </button>
        </div>
      ) : null}
      <nav className="tools">
        {TOOLS.map((type) => (
          <button key={type} type="button" disabled={!idle} onClick={() => void useEditor.getState().beginCreate(type)}>
            <i style={{ background: KIND_COLOR[type] }} />
            {EVENT_LABEL[type]}
          </button>
        ))}
      </nav>
      <FlowCanvas />
      <PropertyPanel />
      <LogPanel scriptPath={scriptPath} hint={!online && idle ? '连接设备后才能截图和运行' : ''} />
      {busy ? <div className="busy-overlay">{busy}</div> : null}
      <Annotator />
      {waitOpen ? <WaitDialog /> : null}
      {countBreakOpen ? <CountBreakDialog /> : null}
    </div>
  )
}

function CountBreakDialog() {
  const [limit, setLimit] = useState(1)
  return (
    <div className="modal-backdrop">
      <form
        className="dialog"
        onSubmit={(event) => {
          event.preventDefault()
          useEditor.getState().addCountBreak(limit)
        }}
      >
        <h2>计数中断</h2>
        <label className="field">
          <span>第几次进入时停止</span>
          <input
            type="number"
            min={1}
            value={limit}
            onChange={(event) => setLimit(Math.max(1, Number(event.target.value) || 1))}
          />
        </label>
        <div className="form-actions">
          <button type="button" className="ghost" onClick={() => useEditor.getState().setCountBreakOpen(false)}>
            取消
          </button>
          <button type="submit">添加</button>
        </div>
      </form>
    </div>
  )
}

function documentTitle(name: string, dirty: boolean): void {
  document.title = `${dirty ? '* ' : ''}${name} - ADB 脚本编辑器`
}

function WaitDialog() {
  const [durationMs, setDurationMs] = useState(1000)
  return (
    <div className="modal-backdrop">
      <form
        className="dialog"
        onSubmit={(event) => {
          event.preventDefault()
          useEditor.getState().addWait(durationMs)
        }}
      >
        <h2>等待</h2>
        <label className="field">
          <span>时长（毫秒）</span>
          <input
            type="number"
            min={0}
            value={durationMs}
            onChange={(event) => setDurationMs(Number(event.target.value) || 0)}
          />
        </label>
        <div className="form-actions">
          <button type="button" className="ghost" onClick={() => useEditor.getState().setWaitOpen(false)}>
            取消
          </button>
          <button type="submit">添加</button>
        </div>
      </form>
    </div>
  )
}

