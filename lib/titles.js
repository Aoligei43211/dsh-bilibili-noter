/** 标题工具：只保留「标题相似度」（按标题反查 BV 时用）。 */

export function normTitle(text) {
  return String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** bigram Dice 系数，0~1；用于确认搜索结果确实是同一个视频。 */
export function similarity(a, b) {
  const na = normTitle(a)
  const nb = normTitle(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  if (na.includes(nb) || nb.includes(na)) return 1
  const bigrams = (value) => {
    const set = new Set()
    for (let i = 0; i < value.length - 1; i++) set.add(value.slice(i, i + 2))
    return set
  }
  const A = bigrams(na)
  const B = bigrams(nb)
  if (!A.size || !B.size) return 0
  let hit = 0
  for (const item of A) if (B.has(item)) hit++
  return (2 * hit) / (A.size + B.size)
}

export function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export function formatClock(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
