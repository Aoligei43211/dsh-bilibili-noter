/**
 * 逐字稿：转写完成后落盘，笔记用 [[双链]] 指回来。
 *
 * 落盘规则：文件在 <noteDir>/<字幕原始档>/ 下，文件名与笔记同名（同日期同标题），
 * 所以「同一期视频的逐字稿和笔记」在 Obsidian 里挨着。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatClock, formatDuration } from './titles.js'
import { formatDate, renderPattern, uniquePath } from './naming.js'

function yamlString(value) {
  const text = String(value ?? '')
  if (!text) return "''"
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** @param {{record: object, lines: Array<{from:number,text:string}>}} input */
export function buildTranscriptMarkdown({ record, lines = [] }) {
  const head = [
    '---',
    `title: ${yamlString(record.title)}`,
    `bvid: ${yamlString(record.bvid)}`,
    `up主: ${yamlString(record.up)}`,
    `时长: ${yamlString(formatDuration(record.durationSec))}`,
    `来源: ${yamlString('本地语音识别')}`,
    `抓取: ${yamlString(new Date().toISOString())}`,
    '---',
    '',
    `# 逐字稿 · ${record.title || record.bvid}`,
    '',
    '> [!NOTE] 本地语音识别',
    '> 这段文字由本机语音模型转写，可能有同音字错误（人名、专有名词尤甚），引用前请核对原视频。',
    '',
    ''
  ]

  const body = []
  const chapters = Array.isArray(record.chapters) ? record.chapters : []
  // 语音识别是秒级精度，同一秒内常有 2~3 段；时间戳保证严格递增（只影响展示）
  const displayFrom = []
  let lastShown = -1
  for (const line of lines) {
    let from = Math.max(0, Math.round(Number(line.from) || 0))
    if (from <= lastShown) from = lastShown + 1
    displayFrom.push(from)
    lastShown = from
  }
  const at = (index) => `[${formatClock(displayFrom[index])}]`

  if (chapters.length && lines.length) {
    const covered = new Set()
    for (const chapter of chapters) {
      const inRange = []
      lines.forEach((line, index) => {
        if (line.from >= chapter.from && line.from < chapter.to) inRange.push(index)
      })
      if (!inRange.length) continue
      body.push(`## [${formatClock(chapter.from)}] ${chapter.content || '未命名章节'}`, '')
      for (const index of inRange) {
        covered.add(index)
        body.push(`- ${at(index)} ${lines[index].text}`)
      }
      body.push('')
    }
    const rest = lines.map((_, index) => index).filter((index) => !covered.has(index))
    if (rest.length) {
      body.push('## 其余内容', '')
      for (const index of rest) body.push(`- ${at(index)} ${lines[index].text}`)
      body.push('')
    }
  } else if (lines.length) {
    body.push('## 全文', '')
    for (let index = 0; index < lines.length; index++) body.push(`- ${at(index)} ${lines[index].text}`)
    body.push('')
  }

  if (!body.length) {
    body.push('## 说明', '', '这个视频没有识别出可用的语音内容。', '')
  }

  return `${head.join('\n')}${body.join('\n')}`.replace(/\n{3,}/g, '\n\n')
}

export function writeTranscript(paths, config, record, markdown) {
  mkdirSync(paths.transcriptDir, { recursive: true })
  const base = renderPattern(config.fileNamePattern, {
    title: record.title,
    up: record.up,
    bvid: record.bvid,
    date: formatDate(record.createdAt)
  })
  const file = uniquePath(paths.transcriptDir, base, '.md')
  writeFileSync(file, markdown, 'utf8')
  return file
}

/** 逐字稿在笔记里的双链目标（Obsidian 用「目录/文件名」，不带扩展名）。 */
export function transcriptLink(paths, filePath) {
  const folder = paths.transcriptDir.split(/[\\/]/).pop() || ''
  const name = String(filePath || '').split(/[\\/]/).pop().replace(/\.md$/i, '')
  return `${folder}/${name}`
}
