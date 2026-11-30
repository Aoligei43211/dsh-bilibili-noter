/** 原子读写 JSON + 任务进度 + 已处理清单。 */
import { readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function readJson(file, fallback) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp.${process.pid}`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

export function appendLog(file, line) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`, 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}

/**
 * state.json 只放「当前任务」这种短命状态；已处理清单由 recordings.json 承载。
 * 所有写盘都吞异常：宿主里一次未捕获的写盘失败就会让进程退出。
 */
export class Store {
  constructor(paths) {
    this.paths = paths
    this.state = readJson(paths.stateFile, {})
    this.recordings = readJson(paths.recordingsFile ?? `${paths.stateDir}/recordings.json`, {})
    if (!Array.isArray(this.recordings.items)) this.recordings.items = []
  }

  saveState() {
    try {
      writeJson(this.paths.stateFile, this.state)
      return true
    } catch (error) {
      console.error('[dsh-bilibili-noter] 写 state.json 失败：', error?.message || error)
      return false
    }
  }

  saveRecordings() {
    try {
      writeJson(`${this.paths.stateDir}/recordings.json`, this.recordings)
      return true
    } catch (error) {
      console.error('[dsh-bilibili-noter] 写 recordings.json 失败：', error?.message || error)
      return false
    }
  }

  find(bvid) {
    return this.recordings.items.find((item) => item.bvid === bvid) || null
  }

  upsert(entry) {
    const existing = this.find(entry.bvid)
    if (existing) {
      Object.assign(existing, entry, { updatedAt: Date.now() })
      return existing
    }
    const record = { ...entry, createdAt: Date.now() }
    this.recordings.items.unshift(record)
    if (this.recordings.items.length > 300) this.recordings.items.length = 300
    return record
  }

  get task() {
    return this.state.task || null
  }

  setTask(task) {
    this.state.task = task ? { ...task, updatedAt: Date.now() } : null
    this.saveState()
  }

  log(line) {
    appendLog(this.paths.logFile, line)
  }
}
