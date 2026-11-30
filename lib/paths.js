/** 路径：状态放 DSH home 下，笔记与逐字稿放用户指定的目录。 */
import { mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function ensureDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function makePaths(config) {
  const noteDir = config.noteDir
  const transcriptDir = join(noteDir, config.transcriptDirName)
  const stateDir = join(dshHome(), 'bilibili-noter')
  return {
    noteDir,
    transcriptDir,
    stateDir,
    stateFile: join(stateDir, 'state.json'),
    resolveCacheFile: join(stateDir, 'resolve-cache.json'),
    logFile: join(stateDir, 'noter.log'),
    mediaDir: join(stateDir, 'media'),
    asrRoot: join(stateDir, 'asr')
  }
}

/** 目录建不出来只记录失败项，绝不在加载期抛错（抛错会让宿主 fatal 退出）。 */
export function prepareDirs(paths) {
  const targets = [paths.noteDir, paths.transcriptDir, paths.stateDir, paths.mediaDir, dirname(paths.logFile)]
  const results = []
  for (const dir of targets) {
    try {
      ensureDir(dir)
      results.push({ dir, ok: true })
    } catch (error) {
      results.push({ dir, ok: false, message: String(error?.message || error) })
    }
  }
  return results
}
