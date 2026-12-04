/** 配置：默认值 + 校验。改完需重启 DSH。 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 没配 noteDir 时的落点：<家目录>/Documents/B站视频笔记。第一次运行自动建目录。 */
export function defaultNoteDir() {
  return join(homedir(), 'Documents', 'B站视频笔记')
}

export const DEFAULTS = {
  // 笔记根目录（建议填 Obsidian 库里的一个文件夹；留空用 defaultNoteDir()）
  noteDir: '',
  // 逐字稿子目录名（放在 noteDir 下）
  transcriptDirName: '字幕原始档',
  // 本机语音识别：留空则用 <DSH 状态目录>/asr 下的约定位置
  asrPython: '',
  asrModel: '',
  // 转写完是否删掉下载的视频与转写中间产物
  asrDropMedia: true,
  // 下载质量：32 = 360p（匿名可用里最低的带声画质）
  mediaQuality: 32,
  // LLM
  provider: null,
  model: null,
  maxTokens: 4096,
  sectionMaxTokens: 2048,
  maxContinuations: 3,
  maxSections: 10,
  // 笔记输出
  fileNamePattern: '{date} {title}',
  writer: 'fs',
  maxLinkTitles: 400
}

const NUMBER_KEYS = [
  'maxTokens',
  'sectionMaxTokens',
  'maxContinuations',
  'maxSections',
  'maxLinkTitles',
  'mediaQuality'
]
const BOOL_KEYS = ['asrDropMedia']
const NULLABLE_STRING = ['provider', 'model', 'asrPython', 'asrModel']

export function resolveConfig(raw) {
  const input = raw === null || raw === undefined ? {} : raw
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('dsh-bilibili-noter: 配置必须是对象')
  }
  const config = { ...DEFAULTS }
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue
    if (!(key in DEFAULTS)) throw new Error(`dsh-bilibili-noter: 未知配置项 "${key}"`)
    config[key] = value
  }
  for (const key of NUMBER_KEYS) {
    const value = config[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`dsh-bilibili-noter: ${key} 必须是正数`)
    }
  }
  for (const key of BOOL_KEYS) {
    if (typeof config[key] !== 'boolean') throw new Error(`dsh-bilibili-noter: ${key} 必须是布尔值`)
  }
  for (const key of NULLABLE_STRING) {
    if (config[key] !== null && typeof config[key] !== 'string') {
      throw new Error(`dsh-bilibili-noter: ${key} 必须是字符串或 null`)
    }
  }
  if (config.writer !== 'fs' && config.writer !== 'obsidian') {
    throw new Error('dsh-bilibili-noter: writer 只能是 fs / obsidian')
  }
  config.noteDir = String(config.noteDir || '').trim() || defaultNoteDir()
  config.transcriptDirName = String(config.transcriptDirName || '').trim() || DEFAULTS.transcriptDirName
  config.fileNamePattern = String(config.fileNamePattern || '').trim() || DEFAULTS.fileNamePattern
  for (const key of ['provider', 'model', 'asrPython', 'asrModel']) {
    if (typeof config[key] === 'string' && !config[key].trim()) config[key] = null
  }
  return config
}
