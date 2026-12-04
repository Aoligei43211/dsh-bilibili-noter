/**
 * 宿主 ⇄ 页面 的 HTTP 接口。
 *
 * 页面是同源加载的，所以这里只放行本机请求（Host/Origin 校验）：
 * 接口会触发 B 站请求与写文件，不能让任意网页 POST 到本机端口就能用。
 */
import { asrDiagnostics } from './asr.js'

const PREFIX = '/bilibili-noter'

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function readBody(req, limit = 65536) {
  return new Promise((resolvePromise, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(text))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function isLocalHost(host) {
  if (!host) return false
  const name = String(host).split(':')[0].toLowerCase()
  return name === '127.0.0.1' || name === 'localhost' || name === '[::1]'
}

function trusted(req) {
  if (!isLocalHost(req.headers.host)) return false
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return isLocalHost(new URL(origin).host)
  } catch {
    return false
  }
}

function taskView(store) {
  const task = store.state.task
  if (!task) return null
  // 超过 30 分钟没更新的「进行中」视为上次被中断留下的，不再当成正在跑
  const stale = Date.now() - (task.updatedAt || 0) > 30 * 60 * 1000
  const busyStages = ['meta', 'download', 'transcribe', 'writing']
  return {
    bvid: task.bvid || '',
    title: task.title || '',
    stage: task.stage || 'meta',
    detail: task.detail || '',
    startedAt: task.startedAt || 0,
    updatedAt: task.updatedAt || 0,
    busy: busyStages.includes(task.stage) && !stale,
    stale
  }
}

function recentView(store) {
  return (store.recordings.items || []).slice(0, 12).map((item) => ({
    bvid: item.bvid,
    title: item.title,
    up: item.up || '',
    notePath: item.notePath || '',
    transcriptPath: item.transcriptPath || '',
    createdAt: item.createdAt || 0
  }))
}

export function statePayload({ config, paths, store }) {
  return {
    ok: true,
    task: taskView(store),
    recent: recentView(store),
    noteDir: paths.noteDir,
    transcriptDir: paths.transcriptDir,
    provider: config?.provider || '',
    model: config?.model || '',
    // 页面据此在点「生成」之前就把「语音识别没装」说清楚
    asr: asrDiagnostics(config, paths)
  }
}

export function createHandlers({ config, paths, store, runJob, log }) {
  const guard = (req, res, method) => {
    if (req.method !== method) {
      json(res, 405, { ok: false, message: '方法不允许' })
      return false
    }
    if (!trusted(req)) {
      json(res, 403, { ok: false, message: '只允许本机页面访问' })
      return false
    }
    return true
  }

  return {
    state: async (req, res) => {
      if (!guard(req, res, 'GET')) return
      json(res, 200, statePayload({ config, paths, store }))
    },

    make: async (req, res) => {
      if (!guard(req, res, 'POST')) return
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        return json(res, 400, { ok: false, message: String(error?.message || error) })
      }
      const input = String(body.input || '').trim()
      if (!input) return json(res, 400, { ok: false, message: '请粘贴 BV 号或视频链接' })
      const task = store.state.task
      if (task && ['meta', 'download', 'transcribe', 'writing'].includes(task.stage)) {
        return json(res, 409, { ok: false, code: 'BUSY', message: '已经有一个视频在生成笔记，请等它结束' })
      }
      void runJob(input).catch((error) => log(`job failed input=${input} err=${error?.message || error}`))
      json(res, 200, { ok: true, started: true })
    }
  }
}

export function wrap(handler, log) {
  return async (req, res) => {
    try {
      await handler(req, res)
    } catch (error) {
      log(`route error ${error?.message || error}`)
      try {
        json(res, 500, { ok: false, message: String(error?.message || error) })
      } catch {
        /* 响应已结束 */
      }
    }
  }
}

export { PREFIX }
