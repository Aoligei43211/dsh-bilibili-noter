/** 粘贴的内容 → 视频身份（bvid）。支持 BV 号、av 号、b23.tv 短链、完整链接、标题。 */
import { getView, searchVideo, stripHtml, extractBvid, biliFetch } from './bili-api.js'
import { similarity } from './titles.js'
import { readJson, writeJson } from './store.js'

const TTL = 7 * 24 * 3600 * 1000
const MAX_ENTRIES = 500

export class Resolver {
  constructor({ cacheFile, log }) {
    this.cacheFile = cacheFile
    this.log = log
    this.cache = readJson(cacheFile, { items: {} })
    if (!this.cache.items || typeof this.cache.items !== 'object') this.cache.items = {}
    this.dirty = false
  }

  flush() {
    if (!this.dirty) return
    const keys = Object.keys(this.cache.items)
    if (keys.length > MAX_ENTRIES) {
      keys
        .sort((a, b) => (this.cache.items[a].at || 0) - (this.cache.items[b].at || 0))
        .slice(0, keys.length - MAX_ENTRIES)
        .forEach((key) => delete this.cache.items[key])
    }
    try {
      writeJson(this.cacheFile, this.cache)
    } catch {
      /* 缓存写不进去不影响解析 */
    }
    this.dirty = false
  }

  async resolveByTitle(title) {
    const key = String(title || '').trim().toLowerCase()
    const hit = this.cache.items[key]
    if (hit && Date.now() - (hit.at || 0) < TTL) return hit
    const json = await searchVideo(title).catch((error) => {
      this.log?.(`search failed title=${JSON.stringify(title)} err=${error?.message || error}`)
      return null
    })
    if (json?.code !== 0 || !Array.isArray(json?.data?.result)) return null
    let best = null
    for (const item of json.data.result.slice(0, 8)) {
      if (!item?.bvid) continue
      const clean = stripHtml(item.title)
      const score = similarity(title, clean)
      if (!best || score > best.score) best = { bvid: item.bvid, title: clean, score }
    }
    if (!best || best.score < 0.55) return null
    this.cache.items[key] = { ...best, at: Date.now() }
    this.dirty = true
    this.flush()
    return best
  }

  async resolveInput(rawInput) {
    const input = String(rawInput || '').trim()
    if (!input) return null

    const direct = extractBvid(input)
    if (direct) {
      const view = await getView(direct)
      return { bvid: view.bvid, title: view.title, score: 1, view }
    }

    const avMatch = input.match(/av(\d{6,})/i)
    if (avMatch) {
      const json = await biliFetch(`https://api.bilibili.com/x/web-interface/view?aid=${avMatch[1]}`)
      if (json?.code === 0 && json.data?.bvid) {
        const view = await getView(json.data.bvid)
        return { bvid: view.bvid, title: view.title, score: 1, view }
      }
    }

    if (/^https?:\/\//i.test(input)) {
      try {
        const response = await fetch(input, {
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
          }
        })
        const finalBvid = extractBvid(response.url || '')
        if (finalBvid) {
          const view = await getView(finalBvid)
          return { bvid: view.bvid, title: view.title, score: 1, view }
        }
      } catch {
        /* 短链失败就按标题搜 */
      }
    }

    const byTitle = await this.resolveByTitle(input)
    if (!byTitle) return null
    return { bvid: byTitle.bvid, title: byTitle.title, score: byTitle.score }
  }
}
