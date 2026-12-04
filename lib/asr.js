/**
 * 本地语音识别：下载带声音的视频 → faster-whisper 转写 → 带时间戳的逐字稿。
 *
 * 为什么要有这一层：B 站匿名接口对绝大多数视频不给字幕（player/v2 的 subtitle 为空），
 * 而知识类视频的内容基本都在讲解语音里。这里用本机模型补上，不碰账号、不依赖字幕。
 *
 * 实测要点：
 *  - 匿名 playurl 取 platform=html5&qn=32 拿到的是【带声音的 360p mp4】，
 *    faster-whisper 自己就能读，**不需要 ffmpeg**；
 *  - 转写在 CPU int8 上约等于「音频时长的 1/3」（6 分钟音频约 2~3 分钟）；
 *  - 环境与模型放在 <状态目录>/asr 下，脚本随包携带（scripts/transcribe.py）。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { getMediaUrl, UA } from './bili-api.js'

const execFileP = promisify(execFile)

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'transcribe.py')

const IS_WIN = process.platform === 'win32'

/** 虚拟环境的 python 落点：Windows 在 Scripts\，macOS / Linux 在 bin/。 */
export function defaultPython(venvRoot) {
  return IS_WIN ? join(venvRoot, 'Scripts', 'python.exe') : join(venvRoot, 'bin', 'python')
}

/** 本机 ASR 环境：python + 模型目录 + 脚本，三件都在才算就绪。 */
export function resolveAsrEnv(config, paths) {
  const root = paths.asrRoot
  const python = config?.asrPython || process.env.BILIBILI_NOTER_ASR_PYTHON || defaultPython(join(root, '.venv'))
  const model = config?.asrModel || process.env.BILIBILI_NOTER_ASR_MODEL || join(root, 'model')
  return {
    root,
    python,
    model,
    mediaDir: paths.mediaDir,
    script: SCRIPT,
    ready: existsSync(python) && existsSync(model) && existsSync(SCRIPT)
  }
}

function describeMissing(env) {
  if (!existsSync(env.script)) return `找不到转写脚本：${env.script}`
  if (!existsSync(env.python)) return `本机语音识别环境没装好（缺 ${env.python}），见 README「本地语音识别」`
  if (!existsSync(env.model)) return `本机语音识别模型没下载（缺 ${env.model}），见 README「本地语音识别」`
  return ''
}

/**
 * 就绪诊断：给页面用的结构化版本。
 * 只报「第一件缺的事」——python 没装时模型必然也没装，一次列两件只会让人以为要修两处。
 * @returns {{ready: boolean, python: string, model: string, missing: {what: 'script'|'venv'|'model', path: string}[]}}
 */
export function asrDiagnostics(config, paths) {
  const env = resolveAsrEnv(config, paths)
  const missing = []
  if (!existsSync(env.script)) missing.push({ what: 'script', path: env.script })
  else if (!existsSync(env.python)) missing.push({ what: 'venv', path: env.python })
  else if (!existsSync(env.model)) missing.push({ what: 'model', path: env.model })
  return { ready: env.ready, python: env.python, model: env.model, missing }
}

/** 用 curl 下载（Node 的 fetch 在部分 CDN 副本上会被 403，curl 稳）。 */
async function download(urls, target, log) {
  mkdirSync(dirname(target), { recursive: true })
  // Windows 自带的是 curl.exe；macOS / Linux 上是 curl，写 curl.exe 会直接 ENOENT。
  const curl = IS_WIN ? 'curl.exe' : 'curl'
  let lastError = null
  for (const url of urls) {
    try {
      await execFileP(
        curl,
        [
          '-sS', '-L', '--http1.1', '--retry', '2', '--max-time', '600',
          '-H', `User-Agent: ${UA}`,
          '-H', 'Referer: https://www.bilibili.com/',
          '-o', target, url
        ],
        { timeout: 660000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
      )
      const size = existsSync(target) ? statSync(target).size : 0
      if (size > 256 * 1024) return size
      throw new Error('下载文件过小')
    } catch (error) {
      lastError = error
      log?.(`media download failed host=${hostOf(url)} err=${error?.message || error}`)
    }
  }
  throw new Error(`媒体下载失败：${lastError?.message || lastError}`)
}

function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return '?'
  }
}

/**
 * 下载并转写。
 * @param {(stage: 'download'|'transcribe') => void} [onStage] 进度回调（面板据此显示阶段）
 */
export async function transcribeVideo({ bvid, cid, config, paths, log, onStage }) {
  const env = resolveAsrEnv(config, paths)
  const missing = describeMissing(env)
  if (missing) throw new Error(missing)
  mkdirSync(env.mediaDir, { recursive: true })

  const mediaPath = join(env.mediaDir, `${bvid}-${cid}.mp4`)
  if (!existsSync(mediaPath) || statSync(mediaPath).size < 256 * 1024) {
    onStage?.('download')
    const media = await getMediaUrl(bvid, cid, config.mediaQuality || 32)
    const size = await download(media.urls, mediaPath, log)
    log?.(`media downloaded bvid=${bvid} bytes=${size} qn=${config.mediaQuality || 32}`)
  }

  onStage?.('transcribe')
  const jsonPath = join(env.mediaDir, `${bvid}-${cid}.asr.json`)
  const started = Date.now()
  await execFileP(env.python, [env.script, mediaPath, jsonPath, env.model], {
    timeout: 3600000,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, KMP_DUPLICATE_LIB_OK: 'TRUE' }
  })
  const elapsedSec = Math.round((Date.now() - started) / 1000)
  const payload = JSON.parse(readFileSync(jsonPath, 'utf8'))
  const lines = (payload?.segments || [])
    .map((segment) => ({
      from: Number(segment.start) || 0,
      to: Number(segment.end) || 0,
      text: String(segment.text || '').trim()
    }))
    .filter((segment) => segment.text)
  log?.(`asr done bvid=${bvid} segments=${lines.length} elapsed=${elapsedSec}s`)
  return { ok: lines.length > 0, lines, mediaPath, elapsedSec }
}

/** 删除下载的视频与转写中间产物。 */
export function dropMedia(mediaPath) {
  try {
    const targets = new Set()
    if (mediaPath) {
      targets.add(mediaPath)
      targets.add(mediaPath.replace(/\.mp4$/i, '.asr.json'))
    }
    let removed = 0
    for (const file of targets) {
      if (existsSync(file)) {
        rmSync(file, { force: true })
        removed += 1
      }
    }
    return removed > 0
  } catch {
    return false
  }
}
