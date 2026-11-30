# 验收清单

> 只认客观证据。拿不出证据就不算完成。

| # | 检查项 | 怎么查 | 通过标准 |
| --- | --- | --- | --- |
| 1 | 插件列表 | 设置 → 已安装插件 | `dsh-bilibili-noter` 在且启用；optional 两个按需 |
| 2 | 界面入口 | 看侧边栏底部 | 出现「B站笔记」入口 |
| 3 | 核心功能 | 对话里说「把 BV1hYGd63EnU 做成笔记」，或面板粘贴同一个 BV | 生成笔记 + 逐字稿，中文正常 |
| 4 | 日志 | `~/.dsh/bilibili-noter/noter.log` | 有 `started ... asrReady=true`，无 `failed` |

## 第 3 项细看什么

- 任务阶段应当依次出现：读取视频信息 → 视频下载中 → 视频语音识别中 → 正在按视频结构写笔记 → 已完成。
- 笔记落在 `noteDir`，逐字稿落在 `noteDir/字幕原始档/`，两者同名。
- 笔记开头有 `> [!ABSTRACT] 概述`、`## 知识定位地图`、按视频章节分的小节，以及指向逐字稿的双链。
- 用 UTF-8 打开检查是否中文（GBK 解码会显示乱码，别误判成文件坏了）。

## 已知的「不算失败」

- optional 的两个 Obsidian 插件装不上 → 主插件仍可写文件，记一笔即可。
- 某条视频没有语音（纯音乐/无声）→ 插件报「没有识别出可用的语音内容」，属预期。
- 同一 BV 再问一次 → 返回已有笔记路径并提示「之前已经生成过」，不重复下载转写。

## 结果记录

```
verify:
  plugins:    pass | fail   (实际 N/3)
  ui:         pass | fail   (侧边栏入口是否有)
  function:   pass | fail   (笔记/逐字稿路径、中文是否正常)
  logs:       pass | fail   (asrReady、ERROR 条数)
  optional:   obsidian=ok/skip   obsidian-skills=ok/skip
  conclusion: 通过 / 有条件通过 / 不通过
```
