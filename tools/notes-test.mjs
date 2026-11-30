/**
 * 笔记流水线自检（不联网、不花 token）：
 *  1. 假 LLM 跑 generate()：验证 max-tokens 后的续写拼接；
 *  2. 假 LLM 跑 generateNote()：验证 frontmatter / 摘要 / 知识地图 / 分节 / 结束标记 / 双链。
 *
 * 用法：node tools/notes-test.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { makePaths } from '../lib/paths.js'
import { generate } from '../lib/llm.js'
import { generateNote } from '../lib/notes.js'

let failures = 0
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  if (!ok) failures += 1
}

function makeLlm(replies, { truncateFirst = false } = {}) {
  let call = 0
  const prompts = []
  return {
    prompts,
    listProviders: () => [{ id: 'fake', defaultModel: 'fake-model' }],
    resolveModelInfo: async () => ({ defaultMaxTokens: 4096, context: { contextWindow: 64000 } }),
    stream(options) {
      const index = call++
      prompts.push(options.messages?.[0]?.content?.[0]?.text || '')
      const reply = typeof replies === 'function' ? replies(index, prompts[index]) : replies[Math.min(index, replies.length - 1)]
      const finish = truncateFirst && index === 0 ? { kind: 'max-tokens' } : { kind: 'stop' }
      return (async function* () {
        const text = String(reply || '')
        yield { type: 'text-delta', index: 0, text: text.slice(0, 7) }
        if (text.length > 7) yield { type: 'text-delta', index: 0, text: text.slice(7) }
        yield { type: 'finish', reason: finish }
      })()
    }
  }
}

function makeCtx(llm) {
  return {
    get(name) {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
      return undefined
    },
    effect: (fn) => fn(),
    tools: { register: () => () => {} }
  }
}

const HEADER = [
  '<ABSTRACT>',
  '这期讲矩阵的基础定义与常见特殊矩阵。',
  '</ABSTRACT>',
  '<MAP>',
  '```mermaid',
  'graph TD',
  '  A["线性代数"] --> B["**矩阵**"]',
  '  style B fill:#ff6b6b',
  '```',
  '| 维度 | 内容 |',
  '| --- | --- |',
  '| 上行 | 线性代数 |',
  '| 下行 | 矩阵乘法 |',
  '</MAP>',
  '<TAGS>',
  '线性代数, 矩阵, 数学',
  '</TAGS>'
].join('\n')

const TRANSCRIPT = [
  '---',
  'title: 线性代数 01 矩阵基础',
  '---',
  '',
  '# 逐字稿',
  '',
  '## [00:00] 什么是矩阵',
  '- [00:00] 今天讲矩阵的定义',
  '- [00:30] 矩阵是一个按行列排列的数表',
  '## [05:00] 特殊矩阵',
  '- [05:00] 单位矩阵对角线是一',
  '- [05:20] 对角矩阵只有对角线上有值',
  ''
].join('\n')

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'bili-noter-notes-'))
  try {
    // ---- 1. 续写 ----
    const llm1 = makeLlm(['前半段内容。', '后半段内容。'], { truncateFirst: true })
    const config = resolveConfig({ noteDir: join(tmp, 'notes') })
    const out1 = await generate(makeCtx(llm1), config, {
      system: 's',
      prompt: '写点东西',
      maxTokens: 512
    })
    check('max-tokens 会触发续写', out1.rounds === 2, `rounds=${out1.rounds}`)
    check('续写拼接完整', out1.text === '前半段内容。后半段内容。', JSON.stringify(out1.text))
    check('续写提示带上已写内容末尾', llm1.prompts[1]?.includes('前半段内容'), '')

    // ---- 2. 整篇笔记 ----
    const transcriptPath = join(tmp, 'transcript.md')
    writeFileSync(transcriptPath, TRANSCRIPT, 'utf8')
    const llm2 = makeLlm((index, prompt) => {
      if (index === 0) return HEADER
      const chapter = (String(prompt).match(/现在只写第 \d+ 节：「(.+?)」/) || [])[1] || '小节标题'
      return `## ${index}. ${chapter}\n\n这一节讲了一个要点，并配了一个例子。`
    })
    const ctx2 = makeCtx(llm2)
    const config2 = resolveConfig({ noteDir: join(tmp, 'notes') })
    const paths = makePaths(config2)
    const record = {
      bvid: 'BV1TEST000001',
      title: '线性代数 01 矩阵基础',
      up: '测试UP',
      durationSec: 1200,
      createdAt: Date.now(),
      transcriptPath,
      chapters: [
        { from: 0, to: 300, content: '什么是矩阵' },
        { from: 300, to: 600, content: '特殊矩阵' }
      ],
      upComment: '课件在简介里'
    }
    const result = await generateNote({ ctx: ctx2, config: config2, paths, record, log: () => {} })
    check('生成笔记返回路径', Boolean(result.path), result.path)
    const content = readFileSync(result.path, 'utf8')
    check('frontmatter 以 --- 开头', content.startsWith('---\n'))
    check('含 bvid', content.includes('bvid: BV1TEST000001'))
    check('不再有观看进度条', !content.includes('观看 ≈'))
    check('标注本地语音识别', content.includes('本地语音识别'))
    check('含摘要 callout', content.includes('> [!ABSTRACT]'))
    check('含知识地图 mermaid', content.includes('```mermaid'))
    check('含维度表', content.includes('| 维度 | 内容 |'))
    check('按 UP 主章节分节', content.includes('## 1. 什么是矩阵') && content.includes('## 2. 特殊矩阵'))
    check('含 UP 主补充', content.includes('## UP 主补充') && content.includes('课件在简介里'))
    check('含逐字稿双链', content.includes('[[字幕原始档/'))
    check('含结束标记', content.includes('<!-- BILIBILI-NOTER:END -->'))
    check('调用次数 = 1 头部 + 2 节', llm2.prompts.length === 3, `${llm2.prompts.length} 次`)
    check('没有截断告警', !content.includes('因长度上限被截断'))

    // ---- 3. 无章节时按时间切片（第一次调用是大纲，第二次是头部）----
    const llm3 = makeLlm((index, prompt) => {
      if (index === 0) return '[{"from":0,"to":300,"title":"定义"},{"from":300,"to":600,"title":"运算"}]'
      if (index === 1) return HEADER
      const chapter = (String(prompt).match(/现在只写第 \d+ 节：「(.+?)」/) || [])[1] || '小节'
      return `## ${index - 1}. ${chapter}\n\n内容。`
    })
    const record2 = { ...record, chapters: [] }
    const result2 = await generateNote({ ctx: makeCtx(llm3), config: config2, paths, record: record2, log: () => {} })
    const content2 = readFileSync(result2.path, 'utf8')
    check(
      '无章节时用大纲补章节',
      content2.includes('## 1. 定义') && content2.includes('## 2. 运算'),
      (content2.match(/^## .*$/gm) || []).slice(0, 4).join(' | ')
    )

    console.log('\n生成样例：\n' + content.split('\n').slice(0, 18).join('\n'))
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
