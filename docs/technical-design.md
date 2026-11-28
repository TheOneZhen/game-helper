# ADB 自动化脚本编辑器技术文档

技术选型：**Electron + React**，本地 OCR 使用 **Tesseract.js**（Node 侧车进程）。

---

## 1. 产品目标

桌面端可视化编辑器，连接本地 ADB 设备/模拟器，用「截图 + 点选」编排自动化步骤，支持点击/长按/滑动/等待/区域 OCR 分支/图像相似度分支，并可运行与导出脚本。

一个脚本由多个步骤组成，每个步骤对应一类事件；步骤之间用线条连接，条件类事件支持分支。

---

## 2. 技术栈

| 层级 | 选型 |
|------|------|
| 桌面壳 | Electron（主进程 Node.js） |
| UI | React + TypeScript + Vite |
| 流程图 | React Flow（`@xyflow/react`） |
| 状态 | Zustand |
| 截图标注 | Canvas / Konva |
| ADB | 主进程调用系统 `adb` CLI |
| OCR | Tesseract.js（`chi_sim+eng`），独立 Node 进程，HTTP JSON API |
| 图像相似度 | 与 OCR 同进程，灰度归一化相关系数 |
| 脚本格式 | JSON（`.adbflow`） |

### 2.1 仓库目录骨架

```
game-helper/
  apps/desktop/          # Electron + React
  packages/shared/       # 事件类型、脚本 Schema、IPC 协议
  services/vision/       # Tesseract.js OCR + 图像相似度 Node 服务
  docs/technical-design.md
```

---

## 3. 系统架构

```mermaid
flowchart LR
  subgraph renderer [Renderer_React]
    Editor[FlowEditor]
    Annotator[ScreenshotAnnotator]
    DeviceUI[DevicePanel]
  end
  subgraph main [Main_Electron]
    IPC[IPC_Bridge]
    ADB[AdbService]
    Runner[ScriptRunner]
    VisionClient[VisionClient]
  end
  subgraph side [Vision_Node]
    OCR[Tesseract]
    Sim[ImageSimilarity]
  end
  Device[Android_Emulator]
  Editor --> IPC
  Annotator --> IPC
  DeviceUI --> IPC
  IPC --> ADB
  IPC --> Runner
  IPC --> VisionClient
  ADB -->|shell_input_screencap| Device
  VisionClient --> OCR
  VisionClient --> Sim
  Runner --> ADB
  Runner --> VisionClient
```

### 3.1 职责划分

- **Renderer**：设备列表、流程图、截图标注、步骤属性面板。
- **Main**：ADB、脚本执行、截图落盘、拉起/调用 vision 服务。
- **Vision**：OCR 与图像相似度，避免把重模型塞进 Electron 渲染进程。

Renderer 不直接 spawn `adb` 或识别进程，一律经 Main，保证权限与路径一致。

---

## 4. 事件类型与脚本模型

脚本是有向图：节点 = 步骤，边 = 下一步；条件节点有多条出边（带分支标签）。

### 4.1 公共字段

```ts
type StepId = string;

type EventType =
  | "click"
  | "longPress"
  | "swipe"
  | "wait"
  | "ocrMatch"
  | "imageMatch";

interface StepBase {
  id: StepId;
  type: EventType;
  name: string;
  position: { x: number; y: number }; // 画布坐标
  screenshotPath?: string;            // 创建时截图相对路径
}
```

### 4.2 六类事件

#### 1. 点击事件 `click`

模拟用户点击屏幕。

| 字段 | 类型 | 说明 |
|------|------|------|
| `point` | `{ x: number; y: number }` | 设备物理像素坐标 |
| `tapCount` | `number`（可选） | 点击次数，默认 1 |

#### 2. 长按事件 `longPress`

模拟用户长按屏幕。

| 字段 | 类型 | 说明 |
|------|------|------|
| `point` | `{ x: number; y: number }` | 设备物理像素坐标 |
| `durationMs` | `number` | 长按时长，默认 1000 |

#### 3. 滑动事件 `swipe`

模拟用户滑动屏幕。

| 字段 | 类型 | 说明 |
|------|------|------|
| `from` | `{ x: number; y: number }` | 起点（设备像素） |
| `to` | `{ x: number; y: number }` | 终点（设备像素） |
| `durationMs` | `number` | 滑动时长 |

#### 4. 等待事件 `wait`

模拟用户等待一段时间。无需截图点选。

| 字段 | 类型 | 说明 |
|------|------|------|
| `durationMs` | `number` | 等待毫秒数 |

#### 5. 指定区域文字识别事件 `ocrMatch`

识别指定区域内的文字，并根据文字内容执行下一步操作（分支）。

| 字段 | 类型 | 说明 |
|------|------|------|
| `region` | `{ x, y, w, h }` | 识别区域（设备像素） |
| `matchMode` | `contains \| equals \| regex` | 匹配模式 |
| `expectedText` | `string` | 期望文本或正则 |
| 出边 | — | 通过边的 `sourceHandle: "true" \| "false"` 表达分支 |

#### 6. 图像相似度识别事件 `imageMatch`

对比指定区域的图像，根据是否相似执行下一步操作（分支）。

| 字段 | 类型 | 说明 |
|------|------|------|
| `region` | `{ x, y, w, h }` | 比对区域（设备像素） |
| `templatePath` | `string` | 模板图相对路径 |
| `threshold` | `number` | 相似度阈值，0–1，默认 0.85 |
| 出边 | — | `sourceHandle: "true" \| "false"` |

### 4.3 边与分支

```ts
interface FlowEdge {
  id: string;
  source: StepId;
  target: StepId;
  sourceHandle?: "default" | "true" | "false";
}
```

- 动作节点（`click` / `longPress` / `swipe` / `wait`）：单出口 `default`
- 条件节点（`ocrMatch` / `imageMatch`）：`true` / `false` 两出口
- 执行时：无出边则结束；条件按识别结果选边；缺边记错误并停止

### 4.4 脚本文件（`.adbflow`）

```json
{
  "version": 1,
  "meta": {
    "name": "demo",
    "createdAt": "2026-03-25T00:00:00.000Z",
    "deviceHint": "emulator-5554",
    "entryNodeId": "step-1"
  },
  "viewport": { "width": 1080, "height": 1920 },
  "nodes": [],
  "edges": [],
  "assets": {
    "screenshotsDir": "assets/screenshots",
    "templatesDir": "assets/templates"
  }
}
```

坐标一律为**设备物理像素**；编辑器按截图缩放显示，保存前换算回设备坐标。

### 4.5 节点类型示例

```ts
interface ClickStep extends StepBase {
  type: "click";
  point: { x: number; y: number };
  tapCount?: number;
}

interface LongPressStep extends StepBase {
  type: "longPress";
  point: { x: number; y: number };
  durationMs: number;
}

interface SwipeStep extends StepBase {
  type: "swipe";
  from: { x: number; y: number };
  to: { x: number; y: number };
  durationMs: number;
}

interface WaitStep extends StepBase {
  type: "wait";
  durationMs: number;
}

interface OcrMatchStep extends StepBase {
  type: "ocrMatch";
  region: { x: number; y: number; w: number; h: number };
  matchMode: "contains" | "equals" | "regex";
  expectedText: string;
}

interface ImageMatchStep extends StepBase {
  type: "imageMatch";
  region: { x: number; y: number; w: number; h: number };
  templatePath: string;
  threshold: number;
}

type Step =
  | ClickStep
  | LongPressStep
  | SwipeStep
  | WaitStep
  | OcrMatchStep
  | ImageMatchStep;
```

---

## 5. 编辑器交互

### 5.1 设备连接

1. 启动时 / 手动刷新：执行 `adb devices -l`
2. 列表展示 serial、状态、型号（`adb -s <serial> shell getprop`）
3. 选中设备写入全局 `connectedSerial`
4. 设备断开或变为 `offline` 时，禁用截图与运行并提示用户

### 5.2 创建步骤

1. 用户选择事件类型
2. 主进程执行 `adb exec-out screencap -p` 截取当前屏幕
3. 截图保存为 `assets/screenshots/{stepId}.png`，并在编辑器中打开标注层
4. 点选规则：
   - `click` / `longPress`：单击取点
   - `swipe`：依次取起点与终点
   - `ocrMatch` / `imageMatch`：拖拽框选区域
   - `wait`：无标注，仅填写时长
5. `imageMatch`：框选确认后裁剪区域为 `assets/templates/{stepId}.png`
6. 确认后在 React Flow 画布添加节点；若当前有选中节点，自动从该节点连出 `default`（或条件节点的待连接出口）

### 5.3 画布

- 使用 React Flow 实现节点拖拽、画布缩放、连线
- 条件节点提供两个 source handle（是 / 否），对应 `true` / `false`
- 右侧属性面板可编辑：名称、时长、阈值、OCR 期望文本与匹配模式等
- 节点支持「从设备重新截图并标注」，覆盖坐标与相关资源文件

### 5.4 编辑器布局（逻辑分区）

| 区域 | 内容 |
|------|------|
| 顶部 / 侧边 | 设备选择、刷新、运行 / 暂停 / 停止 |
| 中央 | React Flow 流程图画布 |
| 浮层 / 模态 | 截图标注（创建或重标步骤时） |
| 右侧 | 选中步骤的属性面板 |
| 底部 | 运行日志 |

---

## 6. ADB 执行映射

| 事件 | 实现方式 |
|------|----------|
| `click` | `adb shell input tap x y`（`tapCount > 1` 时重复） |
| `longPress` | `adb shell input swipe x y x y durationMs` |
| `swipe` | `adb shell input swipe x1 y1 x2 y2 durationMs` |
| `wait` | 主进程可取消的 sleep（`setTimeout` + AbortSignal） |
| `ocrMatch` | screencap → 裁剪 `region` → vision OCR → 按 `matchMode` 匹配文本 |
| `imageMatch` | screencap → 裁剪 `region` → vision 与 `templatePath` 比对 |

### 6.1 运行控制

- 开始 / 暂停 / 停止
- 画布高亮当前执行节点
- 日志面板输出每步状态与结果（成功、失败、分支走向、OCR 原文、相似度分数等）

---

## 7. Vision 服务（Tesseract.js）

### 7.1 进程生命周期

- Electron `ready` 后 spawn `services/vision/server.js`（系统 `node`）
- 监听 `127.0.0.1` 随机可用端口，端口号回写主进程配置
- 应用退出时杀掉子进程，避免残留

### 7.2 HTTP API

#### `POST /ocr`

请求：

```json
{
  "imagePath": "C:/path/to/screen.png",
  "region": { "x": 0, "y": 0, "w": 100, "h": 50 }
}
```

也可传 `imageBase64` 代替 `imagePath`。`region` 可选；缺省则整图识别。

响应：

```json
{
  "text": "合并后的全文",
  "lines": [
    { "text": "一行文字", "confidence": 0.98, "box": [[0, 0], [100, 0], [100, 20], [0, 20]] }
  ]
}
```

#### `POST /similarity`

请求：

```json
{
  "imagePath": "C:/path/to/screen.png",
  "templatePath": "C:/path/to/template.png",
  "region": { "x": 10, "y": 20, "w": 80, "h": 40 }
}
```

响应：

```json
{
  "score": 0.92
}
```

### 7.3 算法约定

- OCR 引擎：Tesseract.js，语言包 `chi_sim+eng`
- 首次启动下载语言包到 `services/vision/.cache`，并通过 `/health` 把进度推到 UI
- 相似度：灰度化后按相同尺寸计算归一化相关系数，结果限制在 0 到 1
- 执行引擎将 `score` 与步骤的 `threshold` 比较，决定 `true` / `false` 分支

### 7.4 依赖

- Node.js，与桌面端共用仓库依赖
- `services/vision/package.json` 固定 `tesseract.js` 与 `sharp`
- 在仓库根目录执行 `npm install` 即可，不需要 Python

---

## 8. IPC 契约（Main ↔ Renderer）

```ts
// 设备
"adb:listDevices"     // -> DeviceInfo[]
"adb:setActive"       // { serial } 设置当前设备
"adb:screencap"       // -> { path, width, height }

// 脚本
"script:save"         // { path, document }
"script:load"         // { path } -> document
"script:run"          // { document } | { path }
"script:stop"
"script:pause"
"script:resume"

// 运行进度（Main -> Renderer 事件）
"script:runProgress"  // { stepId, status, message, detail? }

// Vision（经 Main 转发）
"vision:ocr"          // 请求/响应同 /ocr
"vision:similarity"   // 请求/响应同 /similarity
"vision:status"       // { ready, port?, modelLoading?, progress? }
```

### 8.1 DeviceInfo

```ts
interface DeviceInfo {
  serial: string;
  state: "device" | "offline" | "unauthorized" | string;
  product?: string;
  model?: string;
  device?: string;
}
```

---

## 9. 执行引擎逻辑

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Running: run
  Running --> StepExec: nextNode
  StepExec --> Branch: ocr_or_image
  StepExec --> Next: action_or_wait
  Branch --> Next: pick_true_or_false_edge
  Next --> StepExec: has_outgoing
  Next --> Idle: finished
  Running --> Idle: stop_or_error
  Running --> Paused: pause
  Paused --> Running: resume
```

### 9.1 执行要点

1. 入口：优先 `meta.entryNodeId`；否则取入度为 0 的唯一节点；多个入度为 0 则报错
2. 动作 / 等待节点执行完成后，沿 `sourceHandle === "default"` 的出边前进
3. 条件节点：先截图，再 OCR 或相似度；按结果选 `true` / `false` 出边
4. 条件步骤默认**必须**在执行前重新截图；动作步骤默认不强制（可配置）
5. 失败策略默认 **abort**（停止并写日志）；后续可扩展 retry
6. 暂停：在步骤边界生效；停止：取消当前 wait / 中断后续步骤

### 9.2 文本匹配规则

| `matchMode` | 行为 |
|-------------|------|
| `contains` | OCR 全文包含 `expectedText` |
| `equals` | 去首尾空白后完全相等 |
| `regex` | `new RegExp(expectedText)` 对全文测试（注意转义与安全） |

### 9.3 坐标自适应

若脚本 `viewport` 与当前设备 `wm size` 不一致，执行前将脚本内坐标按比例缩放：

```
scaleX = currentWidth / viewport.width
scaleY = currentHeight / viewport.height
```

点与矩形均按该比例变换后再下发 ADB 或裁剪。

---

## 10. 非功能与约束

- 目标平台：Windows 10/11 优先
- 使用随应用打包的 `adb.exe`，以及同目录的 `AdbWinApi.dll`、`AdbWinUsbApi.dll`
- Vision 依赖通过仓库根目录的 `npm install` 安装
- 脚本与 `assets` 使用相对路径引用，便于整体拷贝与分享
- 敏感操作（删除脚本、覆盖模板）需二次确认
- Vision 仅监听本机回环地址，不对外网暴露

---

## 11. 里程碑（实现路线图）

1. **M1**：工程脚手架 + ADB 列表 / 截图 / 点击
2. **M2**：React Flow 编辑器 + 四类动作事件（click / longPress / swipe / wait）
3. **M3**：Vision 服务 + OCR / 图像相似度分支事件
4. **M4**：运行控制、脚本保存加载、坐标自适应与打磨

---

## 12. 附录：模块边界建议

| 包 / 目录 | 职责 |
|-----------|------|
| `packages/shared` | `EventType`、`Step`、`FlowEdge`、`.adbflow` schema、IPC channel 常量 |
| `apps/desktop/src/main` | Electron 入口、`AdbService`、`ScriptRunner`、`VisionClient`、IPC 注册 |
| `apps/desktop/src/renderer` | 设备面板、Flow 编辑器、标注组件、属性面板、日志 |
| `services/vision` | Node HTTP 服务、Tesseract.js、图像相似度 |

本文档为设计基线。桌面端实现位于 `apps/desktop`，共享模型位于 `packages/shared`，识别服务位于 `services/vision`。

## 13. 实现补充

编辑器在第 8 节契约之外增加了这些通道，用于保存草稿和资源文件：

- `adb:wmSize`：读取当前设备分辨率
- `script:ensure` / `script:new`：准备或清空工作区
- `script:setDirty` / `script:probe`：关闭前提示保存，以及测试当前识别步骤
- `app:requestSaveAndClose` / `app:closeNow`：关闭窗口时的保存确认
- `assets:writeTemplate` / `assets:commitScreenshot` / `assets:remove` / `assets:read`：截图与模板文件

坐标仍以脚本 `viewport` 为基准。执行时按当前 `wm size` 或当次截图尺寸缩放。识别服务只监听 `127.0.0.1`。OCR 为 Tesseract.js 中英文语言包，依赖随 `npm install` 安装，语言包在首次启动时下载。
