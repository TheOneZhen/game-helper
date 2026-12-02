import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { DEFAULTS, EVENT_LABEL, type MatchMode, type Point, type Region } from '@game-helper/shared'
import type { AnnotationResult } from '../lib/annotation'
import { useEditor } from '../store'

export function Annotator() {
  const session = useEditor((state) => state.annotator)
  const confirm = useEditor((state) => state.confirmAnnotator)
  const cancel = useEditor((state) => state.cancelAnnotator)
  const imageRef = useRef<HTMLImageElement>(null)
  const dragRef = useRef<Point | null>(null)
  const [name, setName] = useState('')
  const [point, setPoint] = useState<Point | null>(null)
  const [from, setFrom] = useState<Point | null>(null)
  const [to, setTo] = useState<Point | null>(null)
  const [region, setRegion] = useState<Region | null>(null)
  const [tapCount, setTapCount] = useState<number>(DEFAULTS.tapCount)
  const [durationMs, setDurationMs] = useState<number>(DEFAULTS.swipeMs)
  const [expectedTexts, setExpectedTexts] = useState<{ id?: string; text: string }[]>([{ text: '' }])
  const [matchMode, setMatchMode] = useState<MatchMode>('contains')
  const [threshold, setThreshold] = useState<number>(DEFAULTS.threshold)

  useEffect(() => {
    if (!session) return
    setName(session.preset.name)
    setPoint(null)
    setFrom(null)
    setTo(null)
    setRegion(null)
    setTapCount(session.preset.tapCount ?? DEFAULTS.tapCount)
    setDurationMs(session.preset.durationMs ?? (session.eventType === 'longPress' ? DEFAULTS.longPressMs : DEFAULTS.swipeMs))
    setExpectedTexts(session.preset.expectedTexts?.length ? session.preset.expectedTexts : [{ text: '' }])
    setMatchMode(session.preset.matchMode ?? 'contains')
    setThreshold(session.preset.threshold ?? DEFAULTS.threshold)
  }, [session])

  useEffect(() => {
    if (!session) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session, cancel])

  if (!session) return null

  const locate = (event: MouseEvent<HTMLDivElement>): Point | null => {
    const image = imageRef.current
    if (!image) return null
    const bounds = image.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return null
    const x = Math.round(((event.clientX - bounds.left) / bounds.width) * image.naturalWidth)
    const y = Math.round(((event.clientY - bounds.top) / bounds.height) * image.naturalHeight)
    return {
      x: clamp(x, 0, image.naturalWidth - 1),
      y: clamp(y, 0, image.naturalHeight - 1)
    }
  }

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const next = locate(event)
    if (!next) return
    if (session.eventType === 'ocrMatch' || session.eventType === 'imageMatch') {
      dragRef.current = next
      setRegion({ ...next, w: 1, h: 1 })
      return
    }
    if (session.eventType === 'swipe') {
      if (!from || (from && to)) {
        setFrom(next)
        setTo(null)
      } else {
        setTo(next)
      }
      return
    }
    setPoint(next)
  }

  const onMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    const next = locate(event)
    if (!next) return
    setRegion(rectBetween(dragRef.current, next))
  }

  const onMouseUp = () => {
    dragRef.current = null
  }

  const submit = () => {
    const result: AnnotationResult = {
      name,
      tapCount,
      durationMs,
      expectedTexts,
      matchMode,
      threshold,
      imagePoint: point ?? undefined,
      imageFrom: from ?? undefined,
      imageTo: to ?? undefined,
      imageRegion: region ?? undefined
    }
    if (session.eventType === 'imageMatch' && region && imageRef.current) {
      result.templateDataUrl = crop(imageRef.current, region)
    }
    void confirm(result)
  }

  const ready =
    (session.eventType === 'click' && point) ||
    (session.eventType === 'longPress' && point) ||
    (session.eventType === 'swipe' && from && to) ||
    (session.eventType === 'ocrMatch' && region && region.w >= 4 && region.h >= 4 && expectedTexts.some((item) => item.text.trim())) ||
    (session.eventType === 'imageMatch' && region && region.w >= 4 && region.h >= 4)

  return (
    <div className="modal-backdrop">
      <section className="annotator">
        <header className="annotator-head">
          <div>
            <strong>{session.mode === 'create' ? '新建' : '重标'} · {EVENT_LABEL[session.eventType]}</strong>
            <p>{hint(session.eventType)}</p>
          </div>
          <span className="muted">
            {session.imageWidth} × {session.imageHeight}
          </span>
        </header>
        <div className="annotator-body">
          <div className="shot-scroll">
          <div className="shot-wrap" onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp}>
            <img ref={imageRef} src={session.dataUrl} alt="当前屏幕" draggable={false} />
            <svg className="shot-overlay" viewBox={`0 0 ${session.imageWidth} ${session.imageHeight}`}>
              {point ? <circle cx={point.x} cy={point.y} r={18} className="mark-point" /> : null}
              {from ? <circle cx={from.x} cy={from.y} r={14} className="mark-from" /> : null}
              {to ? <circle cx={to.x} cy={to.y} r={14} className="mark-to" /> : null}
              {from && to ? <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="mark-line" /> : null}
              {region ? <rect x={region.x} y={region.y} width={region.w} height={region.h} className="mark-region" /> : null}
            </svg>
          </div>
          </div>
          <form
            className="annotator-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (ready) submit()
            }}
          >
            <label className="field">
              <span>名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            {session.eventType === 'click' ? (
              <NumberField label="点击次数" value={tapCount} min={1} onChange={setTapCount} />
            ) : null}
            {session.eventType === 'longPress' || session.eventType === 'swipe' ? (
              <NumberField label="时长（毫秒）" value={durationMs} min={1} onChange={setDurationMs} />
            ) : null}
            {session.eventType === 'ocrMatch' ? (
              <>
                <label className="field">
                  <span>匹配方式</span>
                  <select value={matchMode} onChange={(event) => setMatchMode(event.target.value as MatchMode)}>
                    <option value="contains">包含</option>
                    <option value="equals">相等</option>
                    <option value="regex">正则</option>
                  </select>
                </label>
                {expectedTexts.map((item, index) => (
                  <label className="field" key={item.id ?? index}>
                    <span>文案 {index + 1}</span>
                    <div className="inline">
                      <input
                        value={item.text}
                        onChange={(event) =>
                          setExpectedTexts((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, text: event.target.value } : entry)))
                        }
                      />
                      {expectedTexts.length > 1 ? (
                        <button type="button" className="ghost" onClick={() => setExpectedTexts((current) => current.filter((_, entryIndex) => entryIndex !== index))}>
                          删除
                        </button>
                      ) : null}
                    </div>
                  </label>
                ))}
                <button type="button" className="ghost" onClick={() => setExpectedTexts((current) => [...current, { text: '' }])}>
                  添加文案
                </button>
              </>
            ) : null}
            {session.eventType === 'imageMatch' ? (
              <NumberField label="相似度阈值" value={threshold} min={0} max={1} step={0.01} onChange={setThreshold} />
            ) : null}
            <p className="muted readout">{readout(session.eventType, point, from, to, region)}</p>
            <div className="form-actions">
              <button type="button" className="ghost" onClick={() => void cancel()}>
                取消
              </button>
              <button type="submit" disabled={!ready}>
                确认
              </button>
            </div>
          </form>
        </div>
      </section>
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

function hint(type: AnnotatorProps): string {
  switch (type) {
    case 'click':
      return '在画面上单击要点击的位置'
    case 'longPress':
      return '在画面上单击要长按的位置'
    case 'swipe':
      return '先点起点，再点终点'
    case 'ocrMatch':
      return '拖拽框选要识别的文字区域'
    case 'imageMatch':
      return '拖拽框选要作为模板的区域'
  }
}

type AnnotatorProps = 'click' | 'longPress' | 'swipe' | 'ocrMatch' | 'imageMatch'

function readout(
  type: AnnotatorProps,
  point: Point | null,
  from: Point | null,
  to: Point | null,
  region: Region | null
): string {
  if ((type === 'click' || type === 'longPress') && point) return `坐标 ${point.x}, ${point.y}`
  if (type === 'swipe') return `起点 ${from ? `${from.x}, ${from.y}` : '未选'} → 终点 ${to ? `${to.x}, ${to.y}` : '未选'}`
  if (region) return `区域 ${region.x}, ${region.y}，${region.w} × ${region.h}`
  return '尚未选择位置'
}

function rectBetween(a: Point, b: Point): Region {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(1, Math.abs(a.x - b.x)), h: Math.max(1, Math.abs(a.y - b.y)) }
}

function crop(image: HTMLImageElement, region: Region): string {
  const canvas = document.createElement('canvas')
  canvas.width = region.w
  canvas.height = region.h
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法裁剪模板')
  context.drawImage(image, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h)
  return canvas.toDataURL('image/png')
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
