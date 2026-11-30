/**
 * B 站公开接口（匿名，不需要登录）。
 *
 * 只读三类东西：视频元信息与分P、UP 主章节（view_points）、UP 主本人置顶评论。
 * 不读弹幕，也不读普通评论。
 *
 * 接口注意：
 *  - 必须带浏览器 UA + Referer，否则容易被 -412 风控；
 *  - 搜索接口新版本要求 WBI 签名，这里先试普通接口，失败再补签名；
 *  - playurl 用 platform=html5&qn=32 拿到的是「带声音的 360p mp4」，匿名可用、不需要 ffmpeg。
 */

import { createHash } from 'node:crypto'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const REF = 'https://www.bilibili.com/'

export { UA, REF }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let cachedBuvid3 = null
async function getBuvid3() {
  if (cachedBuvid3 !== null) return cachedBuvid3
  try {
    const response = await fetch('https://api.bilibili.com/x/frontend/finger/spi', { headers: { 'User-Agent': UA } })
    const json = await response.json()
    cachedBuvid3 = json?.data?.b_3 || ''
  } catch {
    cachedBuvid3 = ''
  }
  return cachedBuvid3
}

export async function biliFetch(url, { json = true, timeoutMs = 12000, retries = 2 } = {}) {
  const buvid3 = await getBuvid3()
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Referer: REF,
          Accept: 'application/json, text/plain, */*',
          ...(buvid3 ? { Cookie: `buvid3=${buvid3}` } : {})
        },
        signal: controller.signal
      })
      if (response.status === 412) throw new Error('HTTP 412（风控）')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const text = await response.text()
      return json ? JSON.parse(text) : text
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(1200 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError ?? new Error('B站请求失败')
}

// ---- WBI 签名（搜索接口需要）----
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52
]

let cachedWbi = null
let wbiAt = 0

async function getWbiKeys(force = false) {
  const now = Date.now()
  if (!force && cachedWbi && now - wbiAt < 10 * 60 * 1000) return cachedWbi
  const json = await biliFetch('https://api.bilibili.com/x/web-interface/nav')
  const pick = (url) => (String(url || '').split('/').pop() || '').split('.')[0] || ''
  const imgKey = pick(json?.data?.wbi_img?.img_url)
  const subKey = pick(json?.data?.wbi_img?.sub_url)
  if (!imgKey || !subKey) throw new Error('拿不到 WBI 密钥')
  const raw = imgKey + subKey
  cachedWbi = MIXIN_KEY_ENC_TAB.map((index) => raw[index] || '').join('').slice(0, 32)
  wbiAt = now
  return cachedWbi
}

function md5(text) {
  // 用 Node 内置 crypto，避免额外依赖
  return createHash('md5').update(text).digest('hex')
}

async function withWbi(baseUrl, params) {
  const mixin = await getWbiKeys()
  const all = { ...params, wts: Math.floor(Date.now() / 1000) }
  const query = Object.keys(all)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(all[key]).replace(/[!'()*]/g, ''))}`)
    .join('&')
  return `${baseUrl}?${query}&w_rid=${md5(query + mixin)}`
}

// ---- 业务接口 ----

export function extractBvid(input) {
  const match = String(input || '').trim().match(/BV[0-9A-Za-z]{10}/)
  return match ? match[0] : null
}

export async function searchVideo(keyword) {
  const params = { search_type: 'video', keyword }
  try {
    const plain = `https://api.bilibili.com/x/web-interface/search/type?${new URLSearchParams(params).toString()}`
    const json = await biliFetch(plain)
    if (json?.code === 0) return json
  } catch {
    /* 落到签名接口 */
  }
  const signed = await withWbi('https://api.bilibili.com/x/web-interface/wbi/search/type', params)
  return await biliFetch(signed)
}

export function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim()
}

export async function getView(bvid) {
  const json = await biliFetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`)
  if (json?.code !== 0) throw new Error(`view 接口返回 code=${json?.code}`)
  const data = json.data || {}
  return {
    bvid: data.bvid,
    aid: data.aid,
    cid: data.cid ?? data.pages?.[0]?.cid,
    title: data.title || '',
    desc: data.desc || '',
    duration: Number(data.duration) || 0,
    up: data.owner?.name || '',
    upMid: data.owner?.mid,
    pubdate: Number(data.pubdate) || 0,
    category: data.tname || '',
    argue: data.argue_info?.argue_msg || '',
    pages: (data.pages || []).map((page) => ({
      cid: page.cid,
      page: page.page,
      part: page.part || '',
      duration: Number(page.duration) || 0
    }))
  }
}

/** UP 主自己划的章节（没有就返回空数组）。 */
export async function getChapters(aid, cid) {
  try {
    const json = await biliFetch(`https://api.bilibili.com/x/player/wbi/v2?aid=${aid}&cid=${cid}`)
    if (json?.code !== 0) return []
    return (json?.data?.view_points || []).map((point) => ({
      from: Number(point.from) || 0,
      to: Number(point.to) || 0,
      content: String(point.content || '').trim()
    }))
  } catch {
    return []
  }
}

/** UP 主本人的置顶/补充评论；没有就返回 null。 */
export async function getUpperReply(aid, upMid) {
  if (!aid) return null
  try {
    const json = await biliFetch(
      `https://api.bilibili.com/x/v2/reply?type=1&oid=${encodeURIComponent(aid)}&sort=2&ps=20&pn=1`
    )
    if (json?.code !== 0) return null
    const data = json.data || {}
    const candidates = []
    if (data.upper?.top) candidates.push(data.upper.top)
    for (const reply of data.top_replies || []) candidates.push(reply)
    for (const reply of data.replies || []) {
      if (String(reply?.member?.mid) === String(upMid)) candidates.push(reply)
    }
    const mine = candidates.find((reply) => String(reply?.member?.mid) === String(upMid))
    const text = String(mine?.content?.message || '').trim()
    return text ? { text } : null
  } catch {
    return null
  }
}

/** 匿名拿带声音的媒体地址（platform=html5 给的是 mp4，自带音轨）。 */
export async function getMediaUrl(bvid, cid, quality = 32) {
  const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${encodeURIComponent(cid)}&qn=${quality}&fnval=1&platform=html5&high_quality=1`
  const json = await biliFetch(url)
  if (json?.code !== 0) throw new Error(`playurl 返回 code=${json?.code}`)
  const durl = json?.data?.durl?.[0]
  const urls = [durl?.url, ...(durl?.backup_url || [])].filter(Boolean)
  if (!urls.length) throw new Error('没有拿到可用的媒体地址')
  return { urls, bytes: Number(durl.size) || 0 }
}
