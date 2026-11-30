/**
 * 客户端契约自检：不开浏览器，用假的 window/React/ctx 跑一遍 client.js。
 * 校验：模块 id、inject 声明（slots + locale）、槽位注册、首屏渲染、面板自带底色。
 *
 * 用法：node tools/client-contract-test.mjs
 */
let failures = 0
import { readFile } from 'node:fs/promises'
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  if (!ok) failures += 1
}

let loaded = null
const headChildren = []
globalThis.document = {
  head: {
    appendChild(node) {
      headChildren.push(node)
    }
  },
  createElement: (tag) => ({
    tag,
    attributes: {},
    textContent: '',
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    remove() {}
  }),
  visibilityState: 'visible'
}

globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded = definition
    }
  }
}

const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value })
}

async function main() {
  await import('../client.js')
  check('client.js 调用 ModuleLoader.load', Boolean(loaded))
  check('模块 id 与包名一致', loaded?.id === 'dsh-bilibili-noter', String(loaded?.id))

  const moduleExports = loaded.factory((name) => {
    if (name === 'react') return React
    throw new Error(`未预期的 require: ${name}`)
  })
  // 回归点：没声明 locale 时 apply 里一读 ctx.locale 就抛，整个 web boot 会判 entry 失败
  check('inject 含 slots', moduleExports.inject?.includes('slots'), (moduleExports.inject || []).join(','))
  check('inject 含 locale', moduleExports.inject?.includes('locale'), (moduleExports.inject || []).join(','))

  const registrations = []
  let localeRegistered = null
  const ctx = {
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      register(ns, dicts) {
        localeRegistered = { ns, dicts }
        return () => {}
      },
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => {}
    },
    slots: {
      inject(key, callback) {
        check('注册到 sidebar.footer.action', key === 'sidebar.footer.action', key)
        callback()
        return () => {}
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      }
    }
  }

  moduleExports.apply(ctx)
  check('注册 1 个槽位', registrations.length === 1, String(registrations.length))
  const entry = registrations[0]
  check('槽位 id', entry?.options?.id === 'bilibili-noter', String(entry?.options?.id))
  check('label 取到中文', entry?.options?.label() === 'B站笔记', String(entry?.options?.label?.()))
  check('locale 词典已注册', localeRegistered?.ns === 'bilibili-noter' && Boolean(localeRegistered?.dicts?.zh))
  check('注入了面板样式（转圈动画）', headChildren.length === 1 && String(headChildren[0]?.textContent).includes('bili-noter-spin'))

  let renderError = null
  let tree = null
  try {
    tree = entry.component({ wide: true })
    entry.component({ wide: false })
  } catch (error) {
    renderError = error
  }
  check('入口首屏渲染不抛错', renderError === null, renderError ? String(renderError.message || renderError) : '')
  check('入口渲染出元素', Boolean(tree && tree.type), tree ? String(typeof tree.type) : '')

  // 面板自带底色：内联样式里必须出现白色底与 B 站粉蓝，且不依赖宿主 --dsw 令牌
  const source = String(registrations[0].component)
  void source
  const clientSource = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  check('面板底色写死为白色', /backgroundColor: WHITE/.test(clientSource) || /background: WHITE/.test(clientSource))
  check('面板用 B 站粉蓝渐变', /linear-gradient\(90deg, \$\{SKY\}/.test(clientSource))
  check('面板不依赖 --dsw 令牌', !/--dsw-alias-(bg|label|border)/.test(clientSource))
  check('面板有隔离层（不被外部玻璃层混色）', /isolation: 'isolate'/.test(clientSource))
}

main()
  .catch((error) => {
    failures += 1
    console.error('FATAL', error?.stack || error)
  })
  .finally(() => {
    console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`)
    process.exitCode = failures === 0 ? 0 : 1
  })
