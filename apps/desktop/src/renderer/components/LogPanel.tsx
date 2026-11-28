import { useEffect, useRef } from 'react'
import { useEditor } from '../store'

export function LogPanel({ scriptPath, hint }: { scriptPath: string | null; hint: string }) {
  const logs = useEditor((state) => state.logs)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [logs])

  return (
    <section className="logs">
      <header>
        <span title={scriptPath ?? ''}>
          运行日志
          <em>{scriptPath ? ` · ${fileName(scriptPath)}` : ' · 未保存'}{hint ? ` · ${hint}` : ''}</em>
        </span>
        <button type="button" className="ghost tiny" onClick={() => useEditor.getState().clearLogs()}>
          清空
        </button>
      </header>
      <div className="log-list">
        {logs.length === 0 ? <p className="muted">运行脚本后，每一步的结果会显示在这里。</p> : null}
        {logs.map((item) => (
          <div key={item.id} className={`log-line ${item.status}`}>
            <time>{formatTime(item.time)}</time>
            <span>{item.message}</span>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </section>
  )
}

function fileName(path: string): string {
  const parts = path.split(/[/\\]/)
  return parts[parts.length - 1] || path
}

function formatTime(time: number): string {
  const date = new Date(time)
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, '0')).join(':')
}
