import { useEffect, useMemo, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  ConnectionLineType,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange
} from '@xyflow/react'
import type { FlowEdge, ScriptDocument } from '@game-helper/shared'
import { KIND_COLOR } from '../lib/format'
import { useEditor } from '../store'
import { StepNode, type StepFlowNode } from './StepNode'

const nodeTypes = { step: StepNode }

export function FlowCanvas() {
  const document = useEditor((state) => state.document)
  const runningStepId = useEditor((state) => state.runningStepId)
  const runState = useEditor((state) => state.runState)
  const [nodes, setNodes] = useState<StepFlowNode[]>([])
  const [edges, setEdges] = useState<Edge[]>([])

  const structureKey = useMemo(
    () =>
      JSON.stringify({
        nodes: document.nodes.map(({ position: _position, ...rest }) => rest),
        edges: document.edges,
        entry: document.meta.entryNodeId
      }),
    [document]
  )

  useEffect(() => {
    const state = useEditor.getState()
    const doc = state.document
    setNodes(
      doc.nodes.map((step) => ({
        id: step.id,
        type: 'step' as const,
        position: step.position,
        selected: step.id === state.selectedId,
        data: {
          step,
          entry: doc.meta.entryNodeId === step.id,
          running: step.id === state.runningStepId
        }
      }))
    )
    setEdges(
      doc.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? 'default',
        label: edgeLabel(doc, edge),
        type: 'smoothstep',
        animated: edge.source === state.runningStepId
      }))
    )
  }, [structureKey, runningStepId])

  const idle = runState === 'idle'

  const onNodesChange = (changes: NodeChange<StepFlowNode>[]) => {
    const removals = changes.filter((change) => change.type === 'remove')
    const rest = changes.filter((change) => change.type !== 'remove')
    setNodes((current) => applyNodeChanges(rest, current))
    if (!idle) return
    for (const change of removals) {
      if (window.confirm('删除该步骤？相关截图和模板会一并删除。')) {
        void useEditor.getState().removeNode(change.id)
      }
    }
  }

  const onEdgesChange = (changes: EdgeChange[]) => {
    setEdges((current) => applyEdgeChanges(changes, current))
    if (!idle) return
    for (const change of changes) {
      if (change.type === 'remove') useEditor.getState().removeEdge(change.id)
    }
  }

  const onConnect = (connection: Connection) => {
    useEditor.getState().connect(connection)
  }

  return (
    <div className="canvas-wrap">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={(_event, node) => useEditor.getState().updateNodePosition(node.id, node.position)}
        onSelectionChange={({ nodes: selected }) => useEditor.getState().setSelected(selected[0]?.id ?? null)}
        nodesDraggable={idle}
        nodesConnectable={idle}
        elementsSelectable
        deleteKeyCode={idle ? ['Backspace', 'Delete'] : null}
        fitView
        colorMode="dark"
        connectionLineType={ConnectionLineType.SmoothStep}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#2c3340" />
        <Controls />
        <MiniMap
          pannable
          zoomable
          maskColor="rgba(0,0,0,0.55)"
          nodeColor={(node) => KIND_COLOR[(node as StepFlowNode).data.step.type]}
        />
        {document.nodes.length === 0 ? (
          <Panel position="top-center">
            <div className="empty-hint">从左侧选择一个事件，截取模拟器画面后点选位置</div>
          </Panel>
        ) : null}
      </ReactFlow>
    </div>
  )
}

function edgeLabel(document: ScriptDocument, edge: FlowEdge): string | undefined {
  const handle = edge.sourceHandle
  if (!handle || handle === 'default') return undefined
  if (handle === 'true') return '是'
  if (handle === 'false') return '否'
  const source = document.nodes.find((node) => node.id === edge.source)
  if (source?.type === 'ocrMatch') return source.expectedTexts.find((item) => item.id === handle)?.text || '文案'
  return undefined
}
