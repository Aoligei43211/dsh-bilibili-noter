/**
 * dsh-bilibili-noter 的页面部分：侧边栏入口 + 一个面板。
 *
 * 面板自带底色（B 站粉/蓝）：内联样式 + `--bili-*` 本地变量，再用 !important 钉住，
 * 不依赖宿主的 `--dsw-*` 主题令牌，也不依赖壁纸插件的玻璃面 —— 壁纸插件只会改写
 * `--dsw-alias-*` 与它自己认领的元素，不会碰 `[data-bili-noter]` 子树。
 *
 * 页面只做三件事：读状态、粘贴 BV 提交、显示到哪一步了。
 */
window.__ModuleLoader__.load({
  id: 'dsh-bilibili-noter',
  factory(require) {
    // 页面侧异常绝不能把整个 web boot 拖垮（DSH 会判 entry 激活失败并重启渲染进程）
    const report = (stage, error) => {
      try {
        console.error(`[dsh-bilibili-noter] ${stage} failed: ${error?.stack || error}`)
      } catch {
        /* 连日志都写不出去就算了 */
      }
    }
    try {
      const React = require('react')
      const h = React.createElement
      const { useCallback, useEffect, useRef, useState } = React

      const NS = 'bilibili-noter'
      const API = '/bilibili-noter'
      const ROOT_ATTR = 'data-bili-noter'

      // B 站色板：粉 #FB7299、蓝 #00A1D6、白 #FFFFFF
      const SKY = '#00A1D6'
      const PINK = '#FB7299'
      const WHITE = '#FFFFFF'
      const INK = '#18191C'
      const INK_SOFT = '#61666D'
      const LINE = '#E3E5E7'
      const SOFT = '#F6F7F8'

      const toggleCss = `
        @keyframes bili-noter-spin { to { transform: rotate(360deg) } }
        .bili-noter__sw { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%;
          background: ${WHITE}; box-shadow: 0 1px 2px rgba(24, 25, 28, .25); transition: left .16s ease; }
        [data-on="1"] > .bili-noter__sw { left: 21px; }
        .bili-noter__spin { display: inline-block; width: 12px; height: 12px; flex: 0 0 auto; border-radius: 50%;
          border: 2px solid ${LINE}; border-top-color: ${PINK}; animation: bili-noter-spin .8s linear infinite; }
      `

      const zh = {
        entry: 'B站笔记',
        title: 'B站视频笔记',
        subtitle: '粘贴 BV 号：下载视频 · 本地识别 · 生成笔记',
        placeholder: '粘贴 BV 号 / 视频链接 / 标题',
        make: '生成笔记',
        making: '处理中…',
        idle: '空闲。粘贴一个 BV 号就能开始。',
        stageMeta: '正在读取视频信息',
        stageDownload: '视频下载中（识别完自动删除）',
        stageTranscribe: '视频语音识别中（faster-whisper）',
        stageWriting: '正在按视频结构写笔记',
        stageDone: '已完成',
        stageFailed: '失败',
        recent: '最近生成',
        recentEmpty: '还没有生成过笔记',
        noteDir: '笔记目录',
        asrWarnVenv: '本机语音识别没装，转写会失败。按 README「语音识别」一次性装好 faster-whisper 与模型。',
        asrWarnModel: '语音识别模型没下载。把 faster-whisper-small 放到 {path}，或改 asrModel 指过去。',
        asrWarnScript: '缺转写脚本 {path}：插件安装不完整，重装一次。',
        error: '出错了：{msg}'
      }
      const en = {
        entry: 'Bili Notes',
        title: 'Bilibili video notes',
        subtitle: 'Paste a BV id: download, transcribe locally, write the note',
        placeholder: 'BV id / video link / title',
        make: 'Write note',
        making: 'Working…',
        idle: 'Idle. Paste a BV id to start.',
        stageMeta: 'Reading video info',
        stageDownload: 'Downloading video (deleted after transcription)',
        stageTranscribe: 'Speech recognition (faster-whisper)',
        stageWriting: 'Writing the note',
        stageDone: 'Done',
        stageFailed: 'Failed',
        recent: 'Recent notes',
        recentEmpty: 'No notes yet',
        noteDir: 'Note folder',
        asrWarnVenv: 'Local speech recognition is not installed; transcription will fail. Follow README → Speech recognition to set up faster-whisper and a model once.',
        asrWarnModel: 'Speech recognition model is missing. Put faster-whisper-small at {path}, or point asrModel at yours.',
        asrWarnScript: 'Transcription script missing at {path}: the install is incomplete, reinstall the plugin.',
        error: 'Failed: {msg}'
      }

      function langOf(ctx) {
        try {
          const snapshot = ctx?.locale?.getSnapshot?.()
          return String(snapshot?.active || snapshot?.id || 'zh')
        } catch {
          return 'zh'
        }
      }
      function makeT(lang) {
        const dict = String(lang || '').startsWith('zh') ? zh : en
        return (key, vars) => {
          let text = dict[key] ?? zh[key] ?? key
          if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
          return text
        }
      }

      /**
       * 语音识别没就绪时，在点「生成」之前就说清楚缺什么。
       * 一次只报第一件缺的事：python 没装时模型必然也没装，列两条只会让人以为要修两处。
       */
      function AsrWarning({ t, asr }) {
        if (!asr || asr.ready !== false) return null
        const first = (asr.missing || [])[0]
        const key = first?.what === 'model' ? 'asrWarnModel' : first?.what === 'script' ? 'asrWarnScript' : 'asrWarnVenv'
        return h(
          'div',
          {
            style: {
              display: 'flex',
              gap: 8,
              alignItems: 'flex-start',
              padding: '9px 12px',
              borderRadius: 8,
              background: '#FFF6F8',
              border: '1px solid #FFD3DE',
              color: '#B23A5B',
              fontSize: 12,
              lineHeight: '17px'
            }
          },
          h('span', { style: { flex: '0 0 auto', fontWeight: 700 } }, '!'),
          h('span', { style: { flex: 1, minWidth: 0 } }, t(key, { path: first?.path || '' }))
        )
      }
      function useLang(ctx) {
        const [lang, setLang] = useState(() => langOf(ctx))
        useEffect(() => {
          const locale = ctx?.locale
          if (!locale || typeof locale.subscribe !== 'function') return undefined
          setLang(langOf(ctx))
          return locale.subscribe(() => setLang(langOf(ctx)))
        }, [ctx])
        return lang
      }

      async function request(path, options) {
        const response = await fetch(`${API}${path}`, {
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          ...options
        })
        let body = null
        try {
          body = await response.json()
        } catch {
          body = null
        }
        if (!response.ok || !body || body.ok === false) throw new Error(body?.message || `HTTP ${response.status}`)
        return body
      }

      // ---- 面板自己的底色：内联常量 + 本地变量，不受宿主主题与壁纸插件影响 ----
      const text = {
        fontFamily: 'var(--bili-font, inherit)',
        color: INK
      }

      function Panel(props) {
        const { ctx, onClose } = props
        const lang = useLang(ctx)
        const t = makeT(lang)
        const [state, setState] = useState(null)
        const [draft, setDraft] = useState('')
        const [sending, setSending] = useState(false)
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const alive = useRef(true)

        const refresh = useCallback(async () => {
          try {
            const next = await request('/state')
            if (alive.current) setState(next)
          } catch {
            /* 静默 */
          }
        }, [])

        useEffect(() => {
          alive.current = true
          void refresh()
          const timer = setInterval(() => {
            if (document.visibilityState === 'hidden') return
            void refresh()
          }, 1500)
          return () => {
            alive.current = false
            clearInterval(timer)
          }
        }, [refresh])

        useEffect(() => {
          const onKey = (event) => {
            if (event.key === 'Escape') onClose()
          }
          window.addEventListener('keydown', onKey)
          return () => window.removeEventListener('keydown', onKey)
        }, [onClose])

        const task = state?.task || null
        const busy = Boolean(task?.busy)
        const make = async () => {
          const input = draft.trim()
          if (!input || sending || busy) return
          setSending(true)
          setError('')
          setNotice('')
          try {
            await request('/make', { method: 'POST', body: JSON.stringify({ input }) })
            setDraft('')
            await refresh()
          } catch (err) {
            setError(String(err.message || err))
          } finally {
            setSending(false)
          }
        }

        const stageLabel = (stage) => {
          switch (stage) {
            case 'download':
              return t('stageDownload')
            case 'transcribe':
              return t('stageTranscribe')
            case 'writing':
              return t('stageWriting')
            case 'done':
              return t('stageDone')
            case 'failed':
              return t('stageFailed')
            default:
              return t('stageMeta')
          }
        }

        return h(
          'div',
          {
            [ROOT_ATTR]: '',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('title'),
            style: {
              ...text,
              width: 620,
              maxWidth: 'calc(100vw - 32px)',
              maxHeight: '84vh',
              overflow: 'auto',
              borderRadius: 14,
              background: WHITE,
              backgroundColor: WHITE,
              boxShadow: '0 24px 64px rgba(24, 25, 28, .32)',
              border: `1px solid ${LINE}`,
              isolation: 'isolate',
              colorScheme: 'light'
            }
          },
          // 顶部：B 站蓝白渐变 + 粉色徽标
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '14px 16px',
                background: `linear-gradient(90deg, ${SKY} 0%, #22B8E8 55%, ${PINK} 100%)`,
                color: WHITE,
                borderTopLeftRadius: 13,
                borderTopRightRadius: 13
              }
            },
            h('span', {
              style: { width: 14, height: 14, borderRadius: 4, background: WHITE, boxShadow: `inset 0 0 0 3px ${PINK}` }
            }),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontWeight: 600, fontSize: 15, lineHeight: '20px' } }, t('title')),
              h('div', { style: { fontSize: 11, opacity: 0.9, marginTop: 1 } }, t('subtitle'))
            ),
            h(
              'button',
              {
                type: 'button',
                onClick: onClose,
                'aria-label': 'close',
                style: {
                  border: 'none',
                  background: 'rgba(255,255,255,.22)',
                  color: WHITE,
                  width: 26,
                  height: 26,
                  borderRadius: '50%',
                  cursor: 'pointer',
                  fontSize: 15,
                  lineHeight: '26px'
                }
              },
              '×'
            )
          ),
          // 输入区
          h(
            'div',
            { style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10, background: WHITE } },
            h(
              'div',
              { style: { display: 'flex', gap: 8 } },
              h('input', {
                type: 'text',
                value: draft,
                placeholder: t('placeholder'),
                onChange: (event) => setDraft(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void make()
                },
                style: {
                  flex: 1,
                  minWidth: 0,
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: `1px solid ${LINE}`,
                  background: WHITE,
                  color: INK,
                  fontSize: 13,
                  outline: 'none'
                }
              }),
              h(
                'button',
                {
                  type: 'button',
                  onClick: make,
                  disabled: sending || busy || !draft.trim(),
                  style: {
                    padding: '9px 16px',
                    borderRadius: 8,
                    border: 'none',
                    background: sending || busy || !draft.trim() ? '#F2A5BE' : PINK,
                    color: WHITE,
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: sending || busy || !draft.trim() ? 'default' : 'pointer',
                    whiteSpace: 'nowrap'
                  }
                },
                sending || busy ? t('making') : t('make')
              )
            ),
            // 状态条
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: SOFT,
                  border: `1px solid ${error ? '#FFB4C6' : LINE}`,
                  color: task?.stage === 'failed' ? '#D9486B' : INK_SOFT,
                  fontSize: 12,
                  lineHeight: '17px'
                }
              },
              busy ? h('span', { className: 'bili-noter__spin' }) : h('span', {
                style: { width: 8, height: 8, borderRadius: '50%', background: task?.stage === 'failed' ? PINK : SKY, flex: '0 0 auto' }
              }),
              h(
                'span',
                { style: { flex: 1, minWidth: 0 } },
                task
                  ? `${stageLabel(task.stage)}${task.title ? ` · ${task.title}` : ''}${task.detail && task.stage === 'failed' ? `：${task.detail}` : ''}`
                  : t('idle')
              )
            ),
            error ? h('div', { style: { fontSize: 12, color: '#D9486B' } }, t('error', { msg: error })) : null,
            h(AsrWarning, { t, asr: state?.asr }),
            notice ? h('div', { style: { fontSize: 12, color: SKY } }, notice) : null,
            // 最近生成
            h('div', { style: { marginTop: 4 } },
              h('div', { style: { fontSize: 12, fontWeight: 600, color: INK, marginBottom: 6 } }, t('recent')),
              (state?.recent || []).length === 0
                ? h('div', { style: { fontSize: 12, color: INK_SOFT } }, t('recentEmpty'))
                : h(
                    'div',
                    { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                    ...(state.recent || []).map((item) =>
                      h(
                        'div',
                        {
                          key: item.bvid,
                          style: {
                            display: 'flex',
                            gap: 8,
                            alignItems: 'baseline',
                            padding: '7px 10px',
                            borderRadius: 8,
                            border: `1px solid ${LINE}`,
                            background: WHITE,
                            fontSize: 12
                          }
                        },
                        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: PINK, flex: '0 0 auto' } }),
                        h(
                          'span',
                          { style: { flex: 1, minWidth: 0, color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                          item.title || item.bvid
                        ),
                        h('span', { style: { color: INK_SOFT, whiteSpace: 'nowrap' } }, item.bvid)
                      )
                    )
                  )
            ),
            h('div', { style: { fontSize: 11, color: INK_SOFT, marginTop: 2 } }, `${t('noteDir')}：${state?.noteDir || '…'}`)
          )
        )
      }

      function Entry(props) {
        const { ctx, wide } = props
        const lang = useLang(ctx)
        const t = makeT(lang)
        const [open, setOpen] = useState(false)
        // 入口本身也带 data 钩子：便于壁纸插件「额外玻璃选择器」与自检定位
        return h(
          React.Fragment,
          null,
          h(
            'button',
            {
              type: 'button',
              title: t('entry'),
              [ROOT_ATTR]: '',
              onClick: () => setOpen(true),
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: wide ? 'flex-start' : 'center',
                gap: 8,
                width: '100%',
                padding: wide ? '6px 8px' : '6px',
                border: 'none',
                borderRadius: 6,
                background: open ? SKY : 'transparent',
                color: open ? WHITE : 'inherit',
                cursor: 'pointer',
                fontSize: 12
              }
            },
            h('span', {
              style: { width: 14, height: 14, borderRadius: 4, background: PINK, boxShadow: 'inset 0 0 0 3px #fff', flex: '0 0 auto' }
            }),
            wide ? h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t('entry')) : null
          ),
          open
            ? h(
                'div',
                {
                  style: {
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9000,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'rgba(24, 25, 28, .45)'
                  },
                  onMouseDown: (event) => {
                    if (event.target === event.currentTarget) setOpen(false)
                  }
                },
                h(Panel, { ctx, onClose: () => setOpen(false) })
              )
            : null
        )
      }

      function apply(ctx) {
        try {
          if (ctx?.locale && typeof ctx.locale.register === 'function') {
            ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-bilibili-noter: locale')
          }
        } catch (error) {
          report('locale', error)
        }
        try {
          if (!ctx?.slots || typeof ctx.slots.inject !== 'function') {
            report('slots', new Error('ctx.slots 不可用'))
            return
          }
          ctx.effect(() => {
            const style = document.createElement('style')
            style.setAttribute('data-bili-noter-style', '')
            style.textContent = toggleCss
            document.head.appendChild(style)
            return () => style.remove()
          }, 'dsh-bilibili-noter: styles')
          ctx.slots.inject('sidebar.footer.action', () =>
            ctx.slots.register(
              { name: 'sidebar.footer.action', id: 'bilibili-noter', order: 90, label: () => makeT(langOf(ctx))('entry') },
              (props) => h(Entry, { ctx, wide: props?.wide })
            )
          )
          console.log('[dsh-bilibili-noter] client active')
        } catch (error) {
          report('slots', error)
        }
      }

      // 客户端服务必须显式声明依赖：没 inject 时 ctx.locale / ctx.slots 是「访问即抛错」
      return { inject: ['slots', 'locale'], apply }
    } catch (error) {
      report('factory', error)
      return { inject: [], apply() {} }
    }
  }
})
