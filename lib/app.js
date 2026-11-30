/**
 * 插件装配：配置 → 目录 → 存储 → 唯一一条流水线 → 工具 / 面板路由。
 *
 * 流水线（runJob）：
 *   解析 BV → 取元信息/章节/UP 置顶评论 → 下载视频 → 本地转写 → 落逐字稿 → 生成笔记
 * 每一步都写进 store.state.task，面板据此显示「读取信息 / 下载中 / 识别中 / 写笔记」。
 */
import { existsSync } from 'node:fs'
import { resolveConfig } from './config.js'
import { makePaths, prepareDirs } from './paths.js'
import { Store } from './store.js'
import { Resolver } from './resolver.js'
import { getView, getChapters, getUpperReply } from './bili-api.js'
import { transcribeVideo, dropMedia, resolveAsrEnv } from './asr.js'
import { buildTranscriptMarkdown, writeTranscript } from './transcripts.js'
import { generateNote } from './notes.js'
import { createHandlers, wrap, PREFIX } from './server.js'
import { registerTools } from './tools.js'

const STAGE_TEXT = {
  meta: '正在读取视频信息',
  download: '视频下载中（识别完自动删除）',
  transcribe: '视频语音识别中（faster-whisper）',
  writing: '正在按视频结构写笔记',
  done: '已完成',
  failed: '失败'
}

export async function applyPlugin(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const paths = makePaths(config)
  const dirResults = prepareDirs(paths)
  const failedState = dirResults.find((item) => item.dir === paths.stateDir && !item.ok)

  const store = new Store(paths)
  const log = (line) => {
    store.log(line)
    if (process.env.BILIBILI_NOTER_DEBUG) console.log(`[dsh-bilibili-noter] ${line}`)
  }

  // 上次若在「进行中」被关掉，把残留标记收成失败，避免面板一直转圈
  const leftover = store.state.task
  if (leftover && ['meta', 'download', 'transcribe', 'writing'].includes(leftover.stage)) {
    store.setTask({ ...leftover, stage: 'failed', detail: '上次任务被中断（DSH 重启）' })
  }
  if (failedState) log(`状态目录不可写：${failedState.message}`)

  const resolver = new Resolver({ cacheFile: paths.resolveCacheFile, log })
  const asrEnv = resolveAsrEnv(config, paths)
  if (!asrEnv.ready) log(`语音识别环境未就绪 python=${asrEnv.python} model=${asrEnv.model}`)

  async function runJob(input) {
    let stage = 'meta'
    const setStage = (next, extra = {}) => {
      stage = next
      store.setTask({ ...(store.state.task || {}), ...extra, stage: next, detail: STAGE_TEXT[next] || next })
    }

    try {
      const resolved = await resolver.resolveInput(input)
      if (!resolved) throw new Error('没有找到这个视频：请检查 BV 号或链接')
      const bvid = resolved.bvid
      setStage('meta', { bvid, title: resolved.title, startedAt: Date.now() })

      const view = resolved.view || (await getView(bvid))
      setStage('meta', { title: view.title })
      const chapters = await getChapters(view.aid, view.cid)
      const upper = await getUpperReply(view.aid, view.upMid)

      // 同一 BV 已经有笔记：直接返回，不重复下载与转写
      const existing = store.find(bvid)
      if (existing?.notePath && existsSync(existing.notePath)) {
        setStage('done', { title: view.title })
        store.saveRecordings()
        return {
          ...existing,
          bvid,
          title: view.title,
          notePath: existing.notePath,
          transcriptPath: existing.transcriptPath,
          warnings: ['这个视频之前已经生成过笔记，本次没有重复处理']
        }
      }

      const record = {
        bvid,
        aid: view.aid,
        cid: view.cid,
        title: view.title || resolved.title || bvid,
        up: view.up,
        durationSec: view.duration,
        desc: String(view.desc || '').slice(0, 4000),
        upComment: upper?.text || '',
        chapters,
        createdAt: Date.now()
      }

      const transcribed = await transcribeVideo({
        bvid,
        cid: view.cid,
        config,
        paths,
        log,
        onStage: (phase) => setStage(phase === 'download' ? 'download' : 'transcribe', { title: view.title })
      })
      if (config.asrDropMedia) dropMedia(transcribed.mediaPath)
      if (!transcribed.lines.length) throw new Error('这个视频没有识别出可用的语音内容')

      const markdown = buildTranscriptMarkdown({ record, lines: transcribed.lines })
      record.transcriptPath = writeTranscript(paths, config, record, markdown)
      log(`transcript written bvid=${bvid} path=${record.transcriptPath} segs=${transcribed.lines.length}`)

      setStage('writing', { title: view.title })
      const note = await generateNote({ ctx, config, paths, record, log })
      record.notePath = note.path
      store.upsert(record)
      store.saveRecordings()
      setStage('done', { title: view.title })
      log(`note written bvid=${bvid} path=${note.path} warnings=${note.warnings.join('|')}`)
      return { ...record, ...note }
    } catch (error) {
      store.setTask({ ...(store.state.task || {}), stage: 'failed', detail: String(error?.message || error) })
      log(`job failed input=${input} stage=${stage} err=${error?.message || error}`)
      throw error
    }
  }

  registerTools({ ctx, store, runJob })

  // 面板路由：webServer 是可选服务，只能经 ctx.inject 拿一次（直接读 ctx.webServer 会抛）
  let routesRegistered = false
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (scope) => {
        const webServer = scope.webServer ?? scope.get?.('webServer')
        if (!webServer || typeof webServer.register !== 'function' || routesRegistered) return
        routesRegistered = true
        const handlers = createHandlers({ config, paths, store, runJob, log })
        for (const [name, handler] of [['state', handlers.state], ['make', handlers.make]]) {
          scope.effect(
            () => {
              try {
                return webServer.register({ kind: 'exact', path: `${PREFIX}/${name}`, handler: wrap(handler, log) })
              } catch (error) {
                log(`路由 ${name} 未注册：${error?.message || error}`)
                return () => {}
              }
            },
            `dsh-bilibili-noter: ${name} route`
          )
        }
        log('routes registered')
      })
    }
  } catch (error) {
    log(`路由注册异常：${error?.message || error}`)
  }

  ctx.effect(
    () => () => {
      resolver.flush()
      log('disposed')
    },
    'dsh-bilibili-noter: lifecycle'
  )

  log(`started noteDir=${paths.noteDir} asrReady=${asrEnv.ready} provider=${config.provider || 'default'}`)
}
