/** 安装本仓库的辅助脚本（可选）：把插件复制到稳定位置并打印安装命令。 */
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')
const target = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'plugins', 'dsh-bilibili-noter')

if (!existsSync(join(repoRoot, 'package.json'))) {
  console.error('[install] 找不到 package.json，请在仓库根目录运行')
  process.exit(1)
}

mkdirSync(dirname(target), { recursive: true })
cpSync(repoRoot, target, {
  recursive: true,
  filter: (src) => !/[\\/](node_modules|\.git)$/.test(src)
})

console.log(`[install] 已复制到：${target}`)
console.log('[install] 下一步：')
console.log(`  dsh plugin --profile <你的 profile> add link:${target}`)
console.log('[install] 然后在仓库的 cordis.patch.yml 里把 noteDir 改成你的笔记目录，重启 DSH。')
