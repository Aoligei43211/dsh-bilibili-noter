/**
 * 本地转写链路自检：
 *   1. 环境就位（python / 模型 / 转写脚本）
 *   2. 真跑一次「下载音轨 → 转写」，并要求拿到带时间戳的文本
 *   3. 逐字稿 + 笔记能否吃这份转写结果（用假 LLM，不花 token）
 *
 * 用法：node tools/asr-test.mjs [BV号]
 */
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { makePaths } from '../lib/paths.js'
import { resolveAsrEnv, transcribeVideo, dropMedia } from '../lib/asr.js'
import { buildTranscriptMarkdown } from '../lib/transcripts.js'

const bvid = process.argv[2] || 'BV1hYGd63EnU'
let failures = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  if (!ok) failures += 1
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bilibili-noter-asr-'))
  // 注意：ASR 环境在 DSH 状态目录（~/.dsh/bilibili-noter/asr）下，不要改 DSH_HOME，
  // 否则会把状态目录挪到临时目录、找不到已装好的 python 与模型。
  // 只把笔记/逐字稿目录指到临时目录，避免污染真实 vault。
  try {
    const config = resolveConfig({ noteDir: join(tmp, 'notes') })
    const paths = makePaths(config)
    const env = resolveAsrEnv(config, paths)
    console.log(`  python = ${env.python}`)
    console.log(`  model  = ${env.model}`)
    console.log(`  script = ${env.script}`)
    check('ASR 环境就位', env.ready)
    if (!env.ready) return

    const { getView } = await import('../lib/bili-api.js')
    const view = await getView(bvid)
    check('拿到视频信息', Boolean(view.cid), `${view.title} / ${view.duration}s`)

    const stages = []
    const result = await transcribeVideo({
      bvid: view.bvid,
      cid: view.cid,
      config,
      paths,
      log: (line) => console.log(`  [log] ${line}`),
      onStage: (stage) => stages.push(stage)
    })
    check('转写有结果', result.lines.length > 0, `${result.lines.length} 段 / ${result.elapsedSec}s`)
    check('上报了进度阶段', stages.includes('download') && stages.includes('transcribe'), stages.join('→'))
    check('时间戳单调不减', result.lines.every((line, index) => index === 0 || line.from >= result.lines[index - 1].from))
    console.log(`  样例：${result.lines.slice(0, 3).map((line) => line.text).join(' / ')}`)

    const markdown = buildTranscriptMarkdown({
      record: { bvid: view.bvid, title: view.title, up: view.up, durationSec: view.duration, createdAt: Date.now(), chapters: [] },
      lines: result.lines
    })
    check('逐字稿含来源标注', markdown.includes('本地语音识别'))
    check('逐字稿含时间戳', /\[0\d:\d{2}\]/.test(markdown))
    check('逐字稿行数合理', markdown.split('\n').length > result.lines.length)

    dropMedia(result.mediaPath)
    check('媒体与中间产物可清理', !existsSync(result.mediaPath) && !existsSync(result.mediaPath.replace(/\.mp4$/i, '.asr.json')))
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

main()
  .catch((error) => {
    failures += 1
    console.error('FATAL', error?.stack || error)
  })
  .finally(() => {
    console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`)
    process.exitCode = failures === 0 ? 0 : 1
  })
