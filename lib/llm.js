/**
 * LLM：走宿主 Cordis 服务 ctx.llm，插件不接触任何 API key。
 *
 * 长文防截断的关键在 generate()：
 *  - 每次调用只看 finish.reason；
 *  - max-tokens 就带着已写内容的末尾续写（最多 maxContinuations 轮）；
 *  - 调用方负责「分节」，所以单次输出永远远小于模型上限。
 */
import { randomUUID } from 'node:crypto'

export function resolveModel(ctx, config) {
  if (config.provider && config.model) return { provider: config.provider, model: config.model }
  try {
    const selection = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    /* 忽略 */
  }
  try {
    const providers = ctx.get?.('llm')?.listProviders?.() ?? []
    for (const provider of providers) {
      const model = provider?.defaultModel || provider?.model
      if (provider?.id && model) return { provider: provider.id, model }
    }
  } catch {
    /* 忽略 */
  }
  throw new Error('找不到可用的 LLM 提供方，请在 DSH 设置里选一个模型')
}

function getLlm(ctx) {
  const llm = ctx.get?.('llm') ?? ctx.llm
  if (!llm || typeof llm.stream !== 'function') throw new Error('LLM 服务不可用')
  return llm
}

function userMessage(text) {
  return { role: 'user', content: [{ type: 'text', text }], id: randomUUID() }
}

async function modelInfo(ctx, provider, model) {
  try {
    const llm = getLlm(ctx)
    if (typeof llm.resolveModelInfo !== 'function') return null
    return await llm.resolveModelInfo(provider, model)
  } catch {
    return null
  }
}

async function streamOnce(ctx, config, { system, prompt, maxTokens, signal, timeoutMs = 240000 }) {
  const llm = getLlm(ctx)
  const { provider, model } = resolveModel(ctx, config)
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal?.reason)
  if (signal) signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('LLM 调用超时')), timeoutMs)
  let text = ''
  let finish = null
  try {
    const stream = llm.stream({
      provider,
      model,
      system,
      messages: [userMessage(prompt)],
      maxTokens,
      signal: controller.signal
    })
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += chunk.text || ''
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
  return { text, truncated: finish?.kind === 'max-tokens' }
}

async function maxOutputBudget(ctx, config, wanted) {
  const { provider, model } = resolveModel(ctx, config)
  const info = await modelInfo(ctx, provider, model)
  const cap = Number(info?.defaultMaxTokens) || 0
  return cap > 0 ? Math.max(512, Math.min(wanted, cap)) : wanted
}

/**
 * 生成一段文本，遇到 max-tokens 自动续写。
 * @returns {Promise<{text: string, truncated: boolean, rounds: number}>}
 */
export async function generate(ctx, config, { system, prompt, maxTokens, signal }) {
  const budget = await maxOutputBudget(ctx, config, maxTokens || config.maxTokens)
  const rounds = Math.max(0, Number(config.maxContinuations) || 0)
  let text = ''
  let nextPrompt = prompt
  for (let index = 0; index <= rounds; index++) {
    const result = await streamOnce(ctx, config, { system, prompt: nextPrompt, maxTokens: budget, signal })
    text += result.text
    if (!result.truncated) return { text, truncated: false, rounds: index + 1 }
    if (index === rounds) return { text, truncated: true, rounds: index + 1 }
    nextPrompt = [
      '下面是这篇内容已经写出来的末尾部分。请从最后一个字符之后**直接接着写**，',
      '不要重复已有内容，不要重新开场，不要写「继续」之类的提示语。',
      '',
      '--- 已写内容的末尾 ---',
      text.slice(-1500)
    ].join('\n')
  }
  return { text, truncated: true, rounds: rounds + 1 }
}
