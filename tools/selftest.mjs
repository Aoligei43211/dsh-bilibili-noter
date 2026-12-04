/**
 * 联网自检：窗口无关，只验证「BV → 元信息 / 章节 / UP 置顶评论 / 媒体地址 / 逐字稿拼装」。
 * 用法：node tools/selftest.mjs [BV号]
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig, defaultNoteDir } from '../lib/config.js'
import { makePaths } from '../lib/paths.js'
import { formatDuration } from '../lib/titles.js'
import { getView, getChapters, getUpperReply, getMediaUrl } from '../lib/bili-api.js'
import { buildTranscriptMarkdown } from '../lib/transcripts.js'

const bvid = process.argv[2] || 'BV1hYGd63EnU'
const tmp = mkdtempSync(join(tmpdir(), 'dsh-bilibili-noter-'))
let failures = 0

function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  if (!ok) failures += 1
}

async function main() {
  const config = resolveConfig({ noteDir: join(tmp, 'notes') })
  const paths = makePaths(config)
  check('config noteDir', config.noteDir === join(tmp, 'notes'))
  check('config mediaQuality', config.mediaQuality === 32)
  // 空 noteDir 不再报错，回落到 <家目录>/Documents/B站视频笔记 —— 别人装完不改配置也能跑
  check('config 空 noteDir 回落到家目录', resolveConfig({}).noteDir === defaultNoteDir())

  const view = await getView(bvid)
  check('getView', Boolean(view.bvid), `${view.title} / ${formatDuration(view.duration)} / ${view.up}`)
  check('view 有 cid', Boolean(view.cid), String(view.cid))

  const chapters = await getChapters(view.aid, view.cid)
  check('getChapters 可用', Array.isArray(chapters), `${chapters.length} 章`)

  const upper = await getUpperReply(view.aid, view.upMid)
  check('getUpperReply 可用', upper === null || typeof upper.text === 'string', upper ? upper.text.slice(0, 24) : '(无置顶)')

  const media = await getMediaUrl(bvid, view.cid, config.mediaQuality)
  check('getMediaUrl 拿到地址', media.urls.length > 0, `${media.urls.length} 个候选，约 ${Math.round(media.bytes / 1024 / 1024)} MB`)

  const markdown = buildTranscriptMarkdown({
    record: { bvid: view.bvid, title: view.title, up: view.up, durationSec: view.duration, createdAt: Date.now(), chapters },
    lines: [
      { from: 0, text: '第一段' },
      { from: 3, text: '第二段' },
      { from: 3, text: '同一秒的第三段' }
    ]
  })
  check('逐字稿有 frontmatter', markdown.startsWith('---\n'))
  check('逐字稿标注本地语音识别', markdown.includes('本地语音识别'))
  check('同一秒的时间戳不重复', !/\[00:03\][\s\S]*\[00:03\]/.test(markdown))
  check('paths.transcriptDir 正确', paths.transcriptDir.endsWith('字幕原始档'))

  console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`)
}

main()
  .catch((error) => {
    console.error('FATAL', error)
    failures += 1
  })
  .finally(() => {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    process.exitCode = failures === 0 ? 0 : 1
  })
