import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { Step } from '@game-helper/shared'
import { KIND_COLOR, summarize } from '../lib/format'

export interface StepNodeData extends Record<string, unknown> {
  step: Step
  entry: boolean
  running: boolean
}

export type StepFlowNode = Node<StepNodeData, 'step'>

export function StepNode({ data, selected }: NodeProps<StepFlowNode>) {
  const step = data.step
  const conditional = step.type === 'ocrMatch' || step.type === 'imageMatch'
  return (
    <div
      className={`step-node${selected ? ' selected' : ''}${data.running ? ' running' : ''}${conditional ? ' conditional' : ''}`}
      style={{ borderLeftColor: KIND_COLOR[step.type] }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="step-top">
        <span className="step-kind">{labelOf(step)}</span>
        {data.entry ? <span className="entry-badge">入口</span> : null}
      </div>
      <div className="step-name">{step.name}</div>
      <div className="step-summary">{summarize(step)}</div>
      {conditional ? (
        <>
          <span className="branch-tag yes">是</span>
          <span className="branch-tag no">否</span>
          <Handle type="source" id="true" position={Position.Right} className="handle-yes" style={{ top: 30 }} />
          <Handle type="source" id="false" position={Position.Right} className="handle-no" style={{ top: 62 }} />
        </>
      ) : (
        <Handle type="source" id="default" position={Position.Right} />
      )}
    </div>
  )
}

function labelOf(step: Step): string {
  switch (step.type) {
    case 'click':
      return '点击'
    case 'longPress':
      return '长按'
    case 'swipe':
      return '滑动'
    case 'wait':
      return '等待'
    case 'countBreak':
      return '计数中断'
    case 'scriptCall':
      return '其他脚本'
    case 'ocrMatch':
      return '文字识别'
    case 'imageMatch':
      return '图像相似'
  }
}
