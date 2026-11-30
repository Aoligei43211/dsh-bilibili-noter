/**
 * Agent 工具：和面板走同一条流水线（粘贴 BV → 转写 → 笔记），不重复实现。
 *
 * 注意：output 必须是 { schema, render } 包装对象，裸 JSON Schema 会让宿主启动即崩。
 */
const textRender = (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }]

function outputSchema(extra = {}) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { ok: { type: 'boolean' }, message: { type: 'string' }, ...extra },
    required: ['ok']
  }
}

export function registerTools({ ctx, store, runJob }) {
  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'bilibili_noter_make',
        description:
          '把一个 B 站视频做成 Obsidian 笔记：粘贴 BV 号或视频链接即可。会下载视频（360p）、本机语音识别出逐字稿，再按视频自身的讲解结构生成笔记。耗时通常是视频时长的 1/3 再加 1~2 分钟。',
        parameters: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: 'BV 号、av 号、b23.tv 短链或完整视频链接' }
          },
          required: ['bvid']
        },
        output: {
          schema: outputSchema({ notePath: { type: 'string' }, transcriptPath: { type: 'string' } }),
          render: textRender
        },
        async execute(args) {
          const input = String(args?.bvid || '').trim()
          if (!input) return { ok: false, message: '请提供 BV 号或视频链接。' }
          const task = store.state.task
          if (task && ['meta', 'download', 'transcribe', 'writing'].includes(task.stage)) {
            return { ok: false, message: `已经有一个视频在生成笔记（${task.title || task.bvid}），请等它结束。` }
          }
          try {
            const result = await runJob(input)
            return {
              ok: true,
              notePath: result.notePath,
              transcriptPath: result.transcriptPath,
              message: [
                `已完成：${result.title}（${result.bvid}）`,
                `笔记：${result.notePath}`,
                `逐字稿：${result.transcriptPath}`,
                result.warnings?.length ? `提醒：${result.warnings.join('；')}` : ''
              ]
                .filter(Boolean)
                .join('\n')
            }
          } catch (error) {
            return { ok: false, message: String(error?.message || error) }
          }
        }
      }),
    'dsh-bilibili-noter: make tool'
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'bilibili_noter_status',
        description: '查看 B 站视频笔记插件现在在做什么，以及最近生成过哪些笔记。',
        parameters: { type: 'object', properties: {} },
        output: {
          schema: outputSchema({
            busy: { type: 'boolean' },
            detail: { type: 'string' }
          }),
          render: textRender
        },
        async execute() {
          const task = store.state.task
          const busy = Boolean(task && ['meta', 'download', 'transcribe', 'writing'].includes(task.stage))
          const recent = (store.recordings.items || []).slice(0, 5)
          const message = [
            busy
              ? `正在处理：${task.title || task.bvid}（${task.detail || task.stage}）`
              : '当前空闲',
            recent.length ? `最近生成：\n${recent.map((item) => `- ${item.title}（${item.bvid}）`).join('\n')}` : '还没有生成过笔记'
          ].join('\n')
          return { ok: true, busy, detail: message, message }
        }
      }),
    'dsh-bilibili-noter: status tool'
  )
}
