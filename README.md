# dsh-bilibili-noter

> 把 B 站视频变成你 Obsidian 里的一篇结构化笔记——一条从「看」到「存」的完整工作流。

```
粘贴 BV 号 → 下载视频（360p，只为取声音） → 本地 faster-whisper 落逐字稿（落完即删）
          → LLM 读逐字稿 → 按视频的章节结构写成 Obsidian 笔记
          → 落到你的 vault，逐字稿双链可回查
```

不登录 B 站账号、不上传音频、不依赖站方字幕，也不需要 ffmpeg。

这个仓库分发的是**一条聚合工作流**：三个插件配合，把「B 站看视频」和「Obsidian 存知识」接成一条线——
`dsh-bilibili-noter` 负责内容加工，`vendor/` 里的两个 Obsidian 插件（MIT，原样搬运）负责落盘与仓库管理。
装一个仓库，就能跑通全程。

---

## 目录

- [它解决什么问题](#它解决什么问题)
- [整条工作流长什么样](#整条工作流长什么样)
- [安装](#安装)
- [配置](#配置)
- [使用](#使用)
- [本地语音识别怎么装](#本地语音识别怎么装)
- [它从 BV 里拿到了什么](#它从-bv-里拿到了什么)
- [生成的笔记长什么样](#生成的笔记长什么样)
- [自检](#自检)
- [已知限制](#已知限制)
- [目录结构](#目录结构)

---

## 它解决什么问题

B 站知识类视频的内容基本只在讲解语音里：

- **站方字幕**：匿名调用 `player/v2` 时绝大多数视频返回 `need_login_subtitle: true` 且字幕为空；
- **弹幕/评论**：是观众反应，不是讲解内容；
- **简介/章节**：只能告诉你「讲了什么主题」。

所以真正的解法是把声音变成文字。本插件下载音频、在本机跑 Whisper 模型转写，再把逐字稿交给模型整理成笔记。

---

## 整条工作流长什么样

| 环节 | 谁负责 | 产物 |
| --- | --- | --- |
| 认出视频 | `dsh-bilibili-noter` | 标题 / 简介 / 时长 / UP 主 / 章节 / UP 置顶评论 |
| 把讲解变成文字 | 本机 faster-whisper | 带时间戳的逐字稿 |
| 整理成笔记 | 你的模型 + 本插件 | 「摘要 + 知识地图 + 按视频章节分节」的 Markdown |
| 落进 vault | 本插件（直接写盘）/ `vendor/dsh-obsidian`（可选） | 笔记 + 逐字稿双链 |
| 管理仓库 | `vendor/dsh-obsidian-skills`（可选） | 让 agent 用 Obsidian 技能整理、双链、Bases |

前两步是本插件独立完成的；后两步**可以直接写文件**，也可以用仓库 `vendor/` 里那两个 Obsidian 插件来管——
它们是原样搬运的 MIT 上游包，跟着本仓库一起分发，所以「装一个仓库就有一条完整流水线」。

> 顺带一提：这类「一套能复现的环境」正是 [dsh-customizer](https://github.com/Aoligei43211/dsh-customizer) 在解决的事。
> 它把插件、配置、验收步骤打包成一个可安装的 bundle，换机器时让 agent 自己按步骤装好，而不是照着 README 手抄命令。
> 本仓库就是用它装起来的。

---

## 安装

### 先回答一个问题：它依赖别的插件吗？

**不依赖。** 实测清单：

| 检查项 | 结果 |
| --- | --- |
| npm 运行时依赖 | **0 个**（`package.json` 没有 `dependencies`；代码只用 `node:` 内置模块） |
| 宿主服务 | 只用 `tools`（必填）和可选的 `webServer`（面板路由；拿不到也不影响对话里使用） |
| 其他 DSH 插件 | 不调用任何插件的工具或 CLI（早先依赖的 `dsh-bili-watch` 已移除） |
| 外部可执行程序 | 只有 Windows 自带的 `curl.exe`；**不需要 ffmpeg** |
| Python | 只给本地语音识别用（faster-whisper），装在 `~/.dsh/bilibili-noter/asr` 下，与别的插件不共享 |

所以**没有需要一起打包的其他插件**——单个目录就是完整插件。

### 方式一：用 dsh-customizer 一键装（推荐）

[dsh-customizer](https://github.com/Aoligei43211/dsh-customizer) 是配套的 DSH 部署/打包插件与技能。它把「一个能用的 DSH 配置」做成可复现的包：先预检版本，再**新建** `clone-*` profile 而不是覆盖你现有的，按 core / ui / optional 分批安装，最后逐项验收，失败只回退那一批。换机器、给同事复现一整套环境时，比手抄命令稳得多。

装 dsh-customizer（一次）：

```powershell
dsh plugin --profile desktop add github:Aoligei43211/dsh-customizer
# 重启 DSH，然后在对话里问「你有哪些 skill」，应能看到 dsh-customizer
```

再把这个仓库交给它：

```powershell
git clone https://github.com/Aoligei43211/dsh-bilibili-noter.git D:\project\dsh-bilibili-noter

# 1) 复制到稳定位置（解压/克隆目录被挪动时 link 会断）
node D:\project\dsh-bilibili-noter\scripts\install.mjs

# 2) 交给 dsh-customizer 的部署流程，或在对话里说：
#    「把 %USERPROFILE%\.dsh\plugins\dsh-bilibili-noter 作为一个 core 插件装进新 profile」
```

装完在 **`~/.dsh/plugins/dsh-bilibili-noter/cordis.patch.yml`** 里把 `noteDir` 改成你的笔记目录，重启 DSH 即可。

> 也可以直接用 dsh-customizer 的 `plugin_manager` 安装：
> `plugin_manager({ action: "install_bundle", target: "D:\\project\\dsh-bilibili-noter" })`。
> 它同时会写进 profile 的依赖和 bundles 列表，效果与本仓库自带的 patch 一致。

### 方式二：直接装本地目录

```powershell
git clone https://github.com/Aoligei43211/dsh-bilibili-noter.git D:\project\dsh-bilibili-noter
dsh plugin --profile desktop add link:D:\project\dsh-bilibili-noter

# 可选：一起装仓库里带的两个 Obsidian 插件（MIT，原样搬运），让 agent 也能直接管 vault
dsh plugin --profile desktop add link:D:\project\dsh-bilibili-noter\vendor\dsh-obsidian
dsh plugin --profile desktop add link:D:\project\dsh-bilibili-noter\vendor\dsh-obsidian-skills
```

> `vendor/` 那两个是可选的：只装主插件也能把笔记写成 `.md` 放进目录，只是 agent 手里没有 Obsidian 工具。
> 如果 profile 里已经从 npm 装过同名包（`dsh-obsidian` / `dsh-obsidian-skills`），**别重复装 vendor 版**，id 会撞。
> 只想用 Obsidian 工具直接管 vault 的话，把配置项 `writer` 改成 `obsidian` 即可。

然后在**仓库里的 `cordis.patch.yml`** 改这一行（这份 patch 会被 profile 自动加载，插件的默认配置就来自这里）：

```yaml
- insert:
    - id: bilibili-noter
      name: dsh-bilibili-noter
      config:
        noteDir: 'D:\Notes\B站视频笔记'   # 换成你自己的 Obsidian 目录
```

重启 DSH，刷新页面。

> 如果你是从 GitHub **克隆**而不是复制目录，`git pull` 可能会覆盖你对这一行的改动——把 `noteDir` 写进 `~/.dsh/profiles/<profile>/cordis.patch.yml` 更稳妥（**用克隆来的那份 patch 安装后**再写，否则会先报一次 `entry "bilibili-noter" not found`）。
>
> **不要用 GitHub 上那份 README 里的占位路径直接跑**：`noteDir` 为占位值时笔记会写到一个不存在的 `D:\Notes`。
> `noteDir` 留空时插件会报「noteDir 不能为空」并保持停用——**不会**拖垮宿主，这是刻意的。

> 改了插件代码必须重启 DSH：插件模块有缓存，改文件不会热更。

---

## 配置

写进 profile 的 `cordis.patch.yml`（用户层，升级不丢），改完重启：

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `noteDir` | **必填** | 笔记根目录，通常是 Obsidian 里的一个文件夹 |
| `transcriptDirName` | `字幕原始档` | 逐字稿子目录名（在 `noteDir` 下） |
| `asrPython` | `~/.dsh/bilibili-noter/asr/.venv/Scripts/python.exe` | faster-whisper 所在 python |
| `asrModel` | `~/.dsh/bilibili-noter/asr/model` | Whisper 模型目录 |
| `asrDropMedia` | `true` | 转写后删掉下载的视频与中间产物 |
| `mediaQuality` | `32` | 下载画质；32 = 360p（匿名可用的最低带声画质） |
| `provider` / `model` | `null` | LLM 提供方，留空跟随 DSH 默认模型 |
| `maxTokens` / `sectionMaxTokens` | `4096` / `2048` | 概述与单节的输出上限 |
| `maxSections` | `10` | 最多拆几节 |
| `maxContinuations` | `3` | 触到 max-tokens 时的续写轮数 |
| `fileNamePattern` | `{date} {title}` | 支持 `{date} {title} {up} {bvid}` |
| `writer` | `fs` | `fs` 直接写 / `obsidian` 走 `dsh-obsidian` 的写工具 |

---

## 使用

**面板**：侧边栏底部的「B站笔记」入口 → 粘贴 BV 号 / 链接 / 标题 → 生成笔记。

面板会实时显示走到哪一步：

| 阶段 | 文案 |
| --- | --- |
| 读取 | 正在读取视频信息 |
| 下载 | 视频下载中（识别完自动删除） |
| 识别 | 视频语音识别中（faster-whisper） |
| 写笔记 | 正在按视频结构写笔记 |
| 完成 / 失败 | 已完成 / 失败（附原因） |

**对话里也能用**：

```
把 BV1hYGd63EnU 做成笔记
```

对应工具 `bilibili_noter_make`；`bilibili_noter_status` 查看当前在做什么、最近生成过什么。

**幂等**：同一个 BV 只会处理一次——已经有笔记时直接返回旧笔记路径，不重复下载和转写。

---

## 本地语音识别怎么装

一次性：

```powershell
# 1. 用 DSH 自带的 python 建环境
$asr = "$env:USERPROFILE\.dsh\bilibili-noter\asr"
& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe" -m venv "$asr\.venv"
& "$asr\.venv\Scripts\python.exe" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3

# 2. 下模型（国内走镜像）
$env:HF_ENDPOINT = 'https://hf-mirror.com'
$env:HF_HUB_DISABLE_XET = '1'
& "$asr\.venv\Scripts\python.exe" -m pip install huggingface_hub
& "$asr\.venv\Scripts\python.exe" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# 把输出的快照目录整个复制成 $asr\model
```

成本与性能（本机实测，CPU）：

| 项 | 值 |
| --- | --- |
| 模型体积 | 约 460 MB（small） |
| 转写速度 | 约为音频时长的 1/3（6 分钟音频 ≈ 2~3 分钟） |
| 下载流量 | 360p 视频约 1.8 MB/分钟 |
| 是否需要 ffmpeg | **不需要**，匿名流本身就是带声 mp4 |

---

## 它从 BV 里拿到了什么

全部匿名、只需一个浏览器 UA + Referer：

| 数据 | 接口 | 用途 |
| --- | --- | --- |
| 标题 / 简介 / 时长 / UP 主 / 分P | `/x/web-interface/view` | 笔记 frontmatter 与「概述」 |
| UP 主自划章节 | `/x/player/wbi/v2` 的 `view_points` | **笔记的分节结构**（有就用） |
| UP 主置顶评论 | `/x/v2/reply` 的 `upper.top` | 笔记的「UP 主补充」 |
| 带声音的 360p mp4 | `/x/player/playurl?platform=html5&qn=32` | 取音频给 Whisper |
| 逐字稿 | 本机 faster-whisper | 笔记正文的唯一事实来源 |

不取弹幕，也不取普通评论。

---

## 生成的笔记长什么样

```markdown
---
tags: [B站, 大数据, Hadoop, HDFS, Spark]
aliases: [大数据怎么处理？Hadoop是什么？]
created: 2026-11-30
bvid: BV14CTLz9EEj
up主: "小白debug"
时长: "8:20"
来源: "本地语音识别"
逐字稿: "[[字幕原始档/2026-11-30 大数据怎么处理？…]]"
---

> [!ABSTRACT] 概述
> …

## 知识定位地图
（mermaid graph TD + | 维度 | 内容 | 表）

## 1. 大数据处理
## 2. Hadoop是什么
…（按视频自己的章节，或按讲解顺序切成的小节）

> [!WARNING] 内容来源
> 本笔记依据本机语音识别出的逐字稿整理，个别专有名词可能与原视频有出入。

## UP 主补充
## 待补充 / 我的疑问
## 参考
- 逐字稿：[[字幕原始档/…]]
- 原视频：https://www.bilibili.com/video/BVxxx
```

分节生成（大纲 → 每节一次调用 → 组装），单次输出远小于模型上限；触到上限会自动续写，组装完再回读校验，不会写出半截笔记。

---

## 自检

不启动 DSH 也能跑：

```powershell
node tools/contract-test.mjs          # 工具契约（output 包装、JSON Schema 子集）
node tools/client-contract-test.mjs   # 页面模块（inject、槽位注册、面板底色）
node tools/notes-test.mjs             # 笔记流水线（假 LLM：续写、模板、双链）
node tools/selftest.mjs   [BV号]      # B站接口 + 逐字稿拼装（联网）
node tools/asr-test.mjs   [BV号]      # 下载 + 真转写一次（慢，要模型）
```

---

## 已知限制

- 只支持 Windows（下载依赖 `curl.exe`；语音识别环境按 Windows 约定路径查找）。
- 视频识别质量取决于 whisper 模型：人名、专有名词可能有同音字错误，笔记顶部会标注。
- 匿名接口拿不到精确播放进度，不记录观看时长。
- 下载的是 360p 视频而不是纯音频：B 站 DASH 音轨需要登录态，匿名只能拿带声 mp4。
- 需要 DSH 处于运行状态：这是常驻应用的前提。

---

## 目录结构

```
dsh-bilibili-noter/
├── package.json          # dsh.bundle.patch + dsh.client
├── cordis.patch.yml      # 插件行（配置模板）
├── index.js              # 宿主入口（初始化失败只停用自己，不拖垮宿主）
├── client.js             # 页面：侧边栏入口 + 面板（自带 B 站粉蓝白底色）
├── lib/
│   ├── app.js            # 装配 + 唯一一条流水线
│   ├── bili-api.js       # B站公开接口（view / 章节 / UP置顶 / playurl）
│   ├── asr.js            # 下载媒体 + 调本机转写
│   ├── notes.js          # 分节生成笔记
│   ├── llm.js            # ctx.llm + max-tokens 续写
│   ├── transcripts.js    # 逐字稿落盘与双链
│   ├── resolver.js       # BV / av / 短链 / 标题 → 视频
│   ├── store.js          # 原子写盘 + 任务进度
│   └── ...
├── scripts/
│   ├── transcribe.py     # faster-whisper 转写脚本
│   └── install.mjs       # 可选：复制到 ~/.dsh/plugins 并打印安装命令
├── vendor/               # 随仓库分发的第三方插件（MIT，原样搬运，可选装）
│   ├── dsh-obsidian/       # 让 agent 直接读写 Obsidian 仓库
│   └── dsh-obsidian-skills/# Obsidian 相关 agent 技能
├── tools/*.mjs           # 自检
└── locale/{zh,en}.json
```

---

## 致谢

- 转写用 [faster-whisper](https://github.com/SYSTRAN/faster-whisper)，模型来自 [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small)。
- `vendor/dsh-obsidian` 来自 [mingzeng21/dsh-obsidian](https://github.com/mingzeng21/dsh-obsidian)（MIT）。
- `vendor/dsh-obsidian-skills` 来自 [stevenjj33/dsh-obsidian-skills](https://github.com/stevenjj33/dsh-obsidian-skills)（MIT）。
- 打包与部署范式来自 [dsh-customizer](https://github.com/Aoligei43211/dsh-customizer)。

## License

MIT。`vendor/` 下的两个插件各自保留上游 LICENSE（同为 MIT）。
