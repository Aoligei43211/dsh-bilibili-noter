/** 文件名与日期：笔记与逐字稿共用一套命名规则。 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Windows + Obsidian 都安全的文件名。 */
export function safeFileName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || '未命名'
}

export function formatDate(ts) {
  const date = new Date(ts || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function renderPattern(pattern, { title, up, bvid, date }) {
  const raw = String(pattern || '{date} {title}')
    .replace(/\{title\}/g, title || '')
    .replace(/\{up\}/g, up || '')
    .replace(/\{bvid\}/g, bvid || '')
    .replace(/\{date\}/g, date || '')
  return safeFileName(raw)
}

/** 同名时追加 (2)(3)…，返回可用路径。 */
export function uniquePath(dir, base, ext = '.md') {
  let candidate = join(dir, `${base}${ext}`)
  let index = 2
  while (existsSync(candidate)) {
    candidate = join(dir, `${base} (${index})${ext}`)
    index += 1
    if (index > 200) break
  }
  return candidate
}
