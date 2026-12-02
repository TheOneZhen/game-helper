import { useEffect, useState } from 'react'
import type { MatchMode, Step } from '@game-helper/shared'
import { eventLabel, summarize } from '../lib/format'
import { useEditor } from '../store'

export function PropertyPanel() {
  const document = useEditor((state) => state.document)
  const selectedId = useEditor((state) => state.selectedId)
  const scriptPath = useEditor((state) => state.scriptPath)
  const step = document.nodes.find((node) => node.id === selectedId) ?? null
  const [preview, setPreview] = useState<string | null>(null)

  useEffect(() => {
    const path = step?.type === 'imageMatch' ? step.templatePath : step?.screenshotPath
    if (!path) {
      setPreview(null)
      return
    }
    let cancelled = false
    void window.api.assets.read(path).then(
      (url) => {
        if (!cancelled) setPreview(url)
      },
      () => {
        if (!cancelled) setPreview(null)
      }
    )
    return () => {
      cancelled = true
    }
  }, [step])

  if (!step) {
    return (
      <aside className="props">
        <h2>脚本</h2>
        <label className="field">
          <span>名称</span>
          <input value={document.meta.name} onChange={(event) => useEditor.getState().setScriptName(event.target.value)} />
        </label>
        <dl className="meta">
          <div>
            <dt>视口</dt>
            <dd>{document.viewport.width && document.viewport.height ? `${document.viewport.width} × ${document.viewport.height}` : '等待第一次截图'}</dd>
          </div>
          <div>
            <dt>步骤</dt>
            <dd>{document.nodes.length}</dd>
          </div>
          <div>
            <dt>文件</dt>
            <dd title={scriptPath ?? ''}>{scriptPath ? fileName(scriptPath) : '未保存'}</dd>
          </div>
        </dl>
        <p className="muted">选中一个步骤后，可以修改坐标、时长和分支条件。</p>
      </aside>
    )
  }

  const patch = (next: Partial<Step>) => useEditor.getState().updateStep(step.id, next)

  return (
    <aside className="props">
      <h2>{eventLabel(step.type)}</h2>
      <label className="field">
        <span>名称</span>
        <input value={step.name} onChange={(event) => patch({ name: event.target.value })} />
      </label>
      <p className="summary-line">{summarize(step)}</p>
      {step.type === 'click' ? (
        <>
          <PointFields label="坐标" value={step.point} onChange={(point) => patch({ point })} />
          <NumberField label="点击次数" value={step.tapCount ?? 1} min={1} onChange={(tapCount) => patch({ tapCount })} />
        </>
      ) : null}
      {step.type === 'longPress' ? (
        <>
          <PointFields label="坐标" value={step.point} onChange={(point) => patch({ point })} />
          <NumberField label="时长（毫秒）" value={step.durationMs} min={1} onChange={(durationMs) => patch({ durationMs })} />
        </>
      ) : null}
      {step.type === 'swipe' ? (
        <>
          <PointFields label="起点" value={step.from} onChange={(from) => patch({ from })} />
          <PointFields label="终点" value={step.to} onChange={(to) => patch({ to })} />
          <NumberField label="时长（毫秒）" value={step.durationMs} min={1} onChange={(durationMs) => patch({ durationMs })} />
        </>
      ) : null}
      {step.type === 'wait' ? (
        <NumberField label="时长（毫秒）" value={step.durationMs} min={0} onChange={(durationMs) => patch({ durationMs })} />
      ) : null}
      {step.type === 'countBreak' ? (
        <NumberField label="停止次数" value={step.limit} min={1} onChange={(limit) => patch({ limit: Math.max(1, Math.round(limit)) })} />
      ) : null}
      {step.type === 'scriptCall' ? (
        <>
          <p className="summary-line">{step.scriptPath || '未选择脚本'}</p>
          <button type="button" className="ghost" onClick={() => void useEditor.getState().replaceScriptCall(step.id)}>
            重新选择
          </button>
        </>
      ) : null}
      {step.type === 'ocrMatch' ? (
        <>
          <RegionFields value={step.region} onChange={(region) => patch({ region })} />
          <label className="field">
            <span>匹配方式</span>
            <select value={step.matchMode} onChange={(event) => patch({ matchMode: event.target.value as MatchMode })}>
              <option value="contains">包含</option>
              <option value="equals">相等</option>
              <option value="regex">正则</option>
            </select>
          </label>
          {step.expectedTexts.map((item, index) => (
            <label className="field" key={item.id}>
              <span>文案 {index + 1}</span>
              <div className="inline">
                <input
                  value={item.text}
                  onChange={(event) =>
                    useEditor.getState().setOcrTexts(
                      step.id,
                      step.expectedTexts.map((entry) => (entry.id === item.id ? { ...entry, text: event.target.value } : entry))
                    )
                  }
                />
                <button
                  type="button"
                  className="ghost"
                  onClick={() => useEditor.getState().setOcrTexts(step.id, step.expectedTexts.filter((entry) => entry.id !== item.id))}
                >
                  删除
                </button>
              </div>
            </label>
          ))}
          <button
            type="button"
            className="ghost"
            onClick={() => useEditor.getState().setOcrTexts(step.id, [...step.expectedTexts, { id: crypto.randomUUID(), text: '' }])}
          >
            添加文案
          </button>
        </>
      ) : null}
      {step.type === 'imageMatch' ? (
        <>
          <RegionFields value={step.region} onChange={(region) => patch({ region })} />
          <NumberField
            label="相似度阈值"
            value={step.threshold}
            min={0}
            max={1}
            step={0.01}
            onChange={(threshold) => patch({ threshold })}
          />
        </>
      ) : null}
      {preview ? <img className="preview" src={preview} alt="" /> : null}
      <div className="prop-actions">
        <button type="button" className="ghost" onClick={() => useEditor.getState().setEntry(step.id)}>
          {document.meta.entryNodeId === step.id ? '当前入口' : '设为入口'}
        </button>
        {step.type !== 'wait' && step.type !== 'countBreak' && step.type !== 'scriptCall' ? (
          <button type="button" className="ghost" onClick={() => void useEditor.getState().beginReannotate(step.id)}>
            重新截图
          </button>
        ) : null}
        {step.type === 'ocrMatch' || step.type === 'imageMatch' ? (
          <button type="button" onClick={() => void useEditor.getState().probe(step.id)}>
            测试识别
          </button>
        ) : null}
        <button
          type="button"
          className="danger"
          onClick={() => {
            if (window.confirm('删除该步骤？相关截图和模板会一并删除。')) void useEditor.getState().removeNode(step.id)
          }}
        >
          删除步骤
        </button>
      </div>
    </aside>
  )
}

function PointFields({
  label,
  value,
  onChange
}: {
  label: string
  value: { x: number; y: number }
  onChange: (value: { x: number; y: number }) => void
}) {
  return (
    <div className="pair">
      <NumberField label={`${label} X`} value={value.x} onChange={(x) => onChange({ ...value, x })} />
      <NumberField label={`${label} Y`} value={value.y} onChange={(y) => onChange({ ...value, y })} />
    </div>
  )
}

function RegionFields({
  value,
  onChange
}: {
  value: { x: number; y: number; w: number; h: number }
  onChange: (value: { x: number; y: number; w: number; h: number }) => void
}) {
  return (
    <div className="pair">
      <NumberField label="X" value={value.x} onChange={(x) => onChange({ ...value, x })} />
      <NumberField label="Y" value={value.y} onChange={(y) => onChange({ ...value, y })} />
      <NumberField label="宽" value={value.w} min={1} onChange={(w) => onChange({ ...value, w })} />
      <NumberField label="高" value={value.h} min={1} onChange={(h) => onChange({ ...value, h })} />
    </div>
  )
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </label>
  )
}

function fileName(path: string): string {
  const parts = path.split(/[/\\]/)
  return parts[parts.length - 1] || path
}
