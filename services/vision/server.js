import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { createWorker } from 'tesseract.js'

const root = dirname(fileURLToPath(import.meta.url))
const port = readPort(process.argv)

const status = {
  ready: false,
  modelLoading: true,
  error: null,
  progress: 0,
  message: '正在加载 OCR 模型（首次运行会下载中文语言包）'
}

let worker = null
let queue = Promise.resolve()

function enqueue(task) {
  const run = queue.then(task, task)
  queue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/health') {
      send(response, 200, status)
      return
    }
    const body = request.method === 'POST' ? await readJson(request) : {}
    if (request.method === 'POST' && request.url === '/ocr') {
      send(response, 200, await recognize(body))
      return
    }
    if (request.method === 'POST' && request.url === '/similarity') {
      send(response, 200, await compare(body))
      return
    }
    send(response, 404, { detail: 'not found' })
  } catch (error) {
    const statusCode = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500
    send(response, statusCode, { detail: error instanceof Error ? error.message : String(error) })
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`vision listening on 127.0.0.1:${port}`)
  void loadWorker()
})

async function loadWorker() {
  try {
    worker = await createWorker('chi_sim+eng', 1, {
      cachePath: join(root, '.cache'),
      logger: (message) => {
        if (typeof message.progress === 'number') status.progress = message.progress
        if (message.status) status.message = `OCR ${message.status}`
      }
    })
    status.ready = true
    status.modelLoading = false
    status.error = null
    status.progress = 1
    status.message = 'OCR 已就绪'
  } catch (error) {
    status.ready = false
    status.modelLoading = false
    status.error = error instanceof Error ? error.message : String(error)
    status.message = 'OCR 加载失败'
  }
}

async function recognize(body) {
  if (!worker) throw httpError(503, status.error || 'OCR 模型仍在加载')
  const image = await imageBuffer(body)
  const rectangle = body.region ? toRectangle(body.region) : undefined
  const result = await enqueue(() => worker.recognize(image, rectangle ? { rectangle } : {}))
  const lines = (result.data.lines ?? [])
    .map((line) => ({
      text: line.text.replace(/\s+\n/g, '').trim(),
      confidence: Number(line.confidence) / 100,
      box: boxFromBbox(line.bbox)
    }))
    .filter((line) => line.text)
  const text = lines.map((line) => line.text).join('\n') || result.data.text.trim()
  return { text, lines }
}

async function compare(body) {
  if (!body.imagePath || !body.templatePath) throw httpError(400, '缺少图像或模板')
  const screen = await grayRaw(await readFile(body.imagePath), body.region)
  const template = await sharp(await readFile(body.templatePath))
    .resize(screen.width, screen.height, { fit: 'fill' })
    .grayscale()
    .raw()
    .toBuffer()
  return { score: correlate(screen.data, template) }
}

async function grayRaw(input, region) {
  const meta = await sharp(input).metadata()
  const imageWidth = meta.width ?? 0
  const imageHeight = meta.height ?? 0
  if (!imageWidth || !imageHeight) throw httpError(400, '无法读取图像')
  let pipeline = sharp(input)
  if (region) {
    const left = clamp(Math.round(region.x), 0, imageWidth - 1)
    const top = clamp(Math.round(region.y), 0, imageHeight - 1)
    const width = clamp(Math.round(region.w), 1, imageWidth - left)
    const height = clamp(Math.round(region.h), 1, imageHeight - top)
    pipeline = pipeline.extract({ left, top, width, height })
  }
  const { data, info } = await pipeline.grayscale().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

function correlate(left, right) {
  if (left.length === 0 || left.length !== right.length) throw httpError(400, '图像尺寸不一致')
  let sumLeft = 0
  let sumRight = 0
  for (let index = 0; index < left.length; index += 1) {
    sumLeft += left[index]
    sumRight += right[index]
  }
  const meanLeft = sumLeft / left.length
  const meanRight = sumRight / right.length
  let numerator = 0
  let leftSquare = 0
  let rightSquare = 0
  for (let index = 0; index < left.length; index += 1) {
    const deltaLeft = left[index] - meanLeft
    const deltaRight = right[index] - meanRight
    numerator += deltaLeft * deltaRight
    leftSquare += deltaLeft * deltaLeft
    rightSquare += deltaRight * deltaRight
  }
  if (leftSquare === 0 && rightSquare === 0) return 1
  const denominator = Math.sqrt(leftSquare * rightSquare)
  if (!denominator) return 0
  return Math.max(0, Math.min(1, numerator / denominator))
}

async function imageBuffer(body) {
  if (typeof body.imagePath === 'string' && body.imagePath) return readFile(body.imagePath)
  if (typeof body.imageBase64 === 'string' && body.imageBase64) return decodeBase64(body.imageBase64)
  throw httpError(400, '缺少图像')
}

function decodeBase64(data) {
  const comma = data.indexOf(',')
  const payload = data.trim().startsWith('data:') && comma >= 0 ? data.slice(comma + 1) : data
  return Buffer.from(payload, 'base64')
}

function toRectangle(region) {
  return {
    left: Math.max(0, Math.round(region.x)),
    top: Math.max(0, Math.round(region.y)),
    width: Math.max(1, Math.round(region.w)),
    height: Math.max(1, Math.round(region.h))
  }
}

function boxFromBbox(bbox) {
  if (!bbox) return []
  return [
    [bbox.x0, bbox.y0],
    [bbox.x1, bbox.y0],
    [bbox.x1, bbox.y1],
    [bbox.x0, bbox.y1]
  ]
}

function readPort(argv) {
  const index = argv.indexOf('--port')
  const port = index >= 0 ? Number(argv[index + 1]) : 0
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('无效端口')
  return port
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch (error) {
        reject(httpError(400, '请求不是有效的 JSON'))
      }
    })
    request.on('error', reject)
  })
}

function send(response, statusCode, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body)
  })
  response.end(body)
}

function httpError(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}
