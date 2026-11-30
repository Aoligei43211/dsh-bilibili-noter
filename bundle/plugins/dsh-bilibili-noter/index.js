/**
 * dsh-bilibili-noter — B 站视频笔记。
 *
 * 核心路径只有一条：
 *   粘贴 BV / 链接 → 下载视频（360p，只为取声）→ 本地 faster-whisper 落逐字稿
 *   → LLM 读逐字稿并按「默认笔记写法」生成 Obsidian 笔记。
 *
 * 只有点按钮才会开始，没有任何窗口监听或后台轮询。
 * 初始化失败不能把宿主带崩：宿主把加载期异常当 fatal，所以这里兜住全部初始化错误。
 */
import { applyPlugin } from './lib/app.js'

export const name = 'dsh-bilibili-noter'
export const inject = ['tools']

export function apply(ctx, config) {
  try {
    const result = applyPlugin(ctx, config)
    if (result && typeof result.catch === 'function') {
      return result.catch((error) => {
        console.error('[dsh-bilibili-noter] 初始化失败（本插件已跳过，不影响宿主）：', error)
      })
    }
    return result
  } catch (error) {
    console.error('[dsh-bilibili-noter] 初始化失败（本插件已跳过，不影响宿主）：', error)
  }
}
