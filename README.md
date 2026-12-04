# dsh-bilibili-noter

Turn a Bilibili video into a structured Obsidian note — paste a BV id, get a note that follows the video's own lesson structure.

`dsh-bilibili-noter` is the content half of a small workflow: fetch the video, transcribe it locally, read the transcript, write the note. The two Obsidian plugins vendored under `vendor/` take care of the last mile into your vault.

## Before you install

The plugin itself has zero npm dependencies — install it and the panel opens. **Only the transcription step needs anything else**, and it fails loudly rather than silently:

| Needed | Why | Where it comes from |
| --- | --- | --- |
| Python 3.10+ | runs the transcription script | DSH ships one at `~/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/python/python.exe` (Windows); macOS / Linux use `python3` |
| `faster-whisper` 1.2.1 + `av` 15.1.0 + `ctranslate2` 4.8.3 | speech recognition on CPU | one venv, four `pip install` lines — [Speech recognition](#speech-recognition) |
| `faster-whisper-small` weights (~460 MB) | the model itself | Hugging Face snapshot, `hf-mirror.com` works from mainland China |
| `curl` | downloads the 360p stream Bilibili serves anonymously | built into Windows 10+, macOS and Linux |
| Network to `bilibili.com` and `huggingface.co` | video metadata, media, model | — |

**Not needed:** ffmpeg (faster-whisper reads the mp4 directly), a Bilibili account, any other DSH plugin, or any build step.

If any of this is missing the panel says so before you paste a BV id, and the job stops with the missing path named.

## Install

Two ways in. Pick by how much you want the agent to do for you.

### Install as a bundle (recommended)

`bundle/` in this repo is a `dsh-bundle/v1` package: the plugin plus the two vendored Obsidian plugins, a version lock, a step-by-step procedure, an acceptance checklist and the pitfalls from every crash this thing had.

```bash
git clone https://github.com/Aoligei43211/dsh-bilibili-noter.git
dsh plugin --profile <profile> add github:Aoligei43211/dsh-customizer   # the installer
```

Then hand the folder to [dsh-customizer](https://github.com/Aoligei43211/dsh-customizer) and say:

> install the bundle at `dsh-bilibili-noter/bundle`

It runs preflight, installs into a fresh `clone-*` profile instead of overwriting yours, installs by tier, asks you for `noteDir`, and ends with a receipt you can read. Details in [`bundle/procedure.md`](bundle/procedure.md).

### Install the plugin directly

```bash
dsh plugin --profile <profile> add github:Aoligei43211/dsh-bilibili-noter
```

No configuration is needed to try it: notes land in `~/Documents/B站视频笔记` (created on first run). To write into an Obsidian vault instead, set `noteDir` in the repo's `cordis.patch.yml` and restart DSH.

### Install from the plugin index

Turn on the experimental **自定义插件索引** bundle, open **发现**, add this source, then click install:

```
https://raw.githubusercontent.com/Aoligei43211/dsh-customizer/main/market/index.json
```

Nothing else is required: zero npm dependencies, no other DSH plugin, no ffmpeg. Local speech recognition needs a one-time Python environment — see [Speech recognition](#speech-recognition).

## The pipeline

Five steps, two of them optional to you.

| Step | Who does it | Output |
| --- | --- | --- |
| identify the video | this plugin, Bilibili's public API | title, description, duration, uploader, chapters, uploader's pinned comment |
| turn speech into text | local faster-whisper | timestamped transcript |
| organize it | your model | summary, knowledge map, sections in the video's order |
| write it into the vault | this plugin, or `vendor/dsh-obsidian` | note plus a wikilink to the transcript |
| manage the vault | `vendor/dsh-obsidian-skills` | Obsidian skills for linking, bases, reorganising |

Steps one to three need only this plugin. Steps four and five fall back to plain file writes unless you install the vendored Obsidian plugins.

## The workflow, in full

Paste a BV id. The plugin downloads the 360p stream for its audio, runs Whisper on this machine, writes the transcript next to the note it then generates. Everything is anonymous: no Bilibili account, no audio upload, no dependence on the site's subtitles, which are empty for most videos anyway.

```
BV id → 360p download → local transcription (video deleted right after) → model → note + transcript
```

The note follows the video, not a template: uploader chapters when they exist, otherwise sections cut from the transcript's own order. A marker at the top of the note says the source was speech recognition, because names may be mis-heard.

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `noteDir` | `~/Documents/B站视频笔记` | root folder for notes; point it at an Obsidian folder to publish into a vault |
| `transcriptDirName` | `字幕原始档` | subfolder for transcripts, inside `noteDir` |
| `asrPython` | `~/.dsh/bilibili-noter/asr/.venv/Scripts/python.exe` (Windows) / `.../bin/python` (macOS, Linux) | python that has faster-whisper |
| `asrModel` | `~/.dsh/bilibili-noter/asr/model` | Whisper model directory |
| `asrDropMedia` | `true` | delete the downloaded video once transcribed |
| `mediaQuality` | `32` | download quality; 32 is 360p, the lowest anonymous stream with audio |
| `provider` / `model` | `null` | LLM route; null follows the DSH default model |
| `writer` | `fs` | `fs` writes files directly, `obsidian` goes through `dsh-obsidian` |

## Speech recognition

One-time setup, about 460 MB of model plus a virtualenv. On CPU the transcription runs at roughly a third of the audio's length.

```powershell
$asr = "$env:USERPROFILE\.dsh\bilibili-noter\asr"
& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe" -m venv "$asr\.venv"
& "$asr\.venv\Scripts\python.exe" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub

$env:HF_ENDPOINT = 'https://hf-mirror.com'
$env:HF_HUB_DISABLE_XET = '1'
& "$asr\.venv\Scripts\python.exe" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# copy the printed snapshot directory to $asr\model
```

On macOS or Linux the same thing with `bin/python` instead of `Scripts\python.exe`:

```bash
asr="$HOME/.dsh/bilibili-noter/asr"
python3 -m venv "$asr/.venv"
"$asr/.venv/bin/python" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub
export HF_ENDPOINT='https://hf-mirror.com' HF_HUB_DISABLE_XET=1
"$asr/.venv/bin/python" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# copy the printed snapshot directory to $asr/model
```

`ctranslate2` ships macOS wheels for arm64 only; on an Intel Mac pin an older release or use another ASR backend.

Check it with `node tools/asr-test.mjs`, which downloads and transcribes one short video end to end.

## Vendored plugins

`vendor/` carries two MIT packages from upstream, unmodified, with their licenses:

| Directory | Upstream | Why it is here |
| --- | --- | --- |
| `dsh-obsidian` | mingzeng21 | lets the agent read and write the vault directly |
| `dsh-obsidian-skills` | stevenjj33 | Obsidian skills for the agent |

Install them only if you want the agent to manage the vault with tools instead of plain file writes. Do not install them twice: if your profile already has the npm packages, the vendored copies collide.

```bash
dsh plugin --profile <profile> add link:<repo>/vendor/dsh-obsidian
dsh plugin --profile <profile> add link:<repo>/vendor/dsh-obsidian-skills
```

## What the plugin does not do

No account, no cookies, no danmaku, no ordinary comments, no view history. It does not watch what you are doing: there is no window listener and no background polling, a task starts only when you ask for one. It does not overwrite an existing note — the same BV id is processed once, and later requests return the note that already exists.

## Shipping the environment

[dsh-customizer](https://github.com/Aoligei43211/dsh-customizer) is the other half: it packages a working DSH setup into an installable bundle, so the next machine gets the same plugins and the same verification steps instead of a list of commands. This repository is installed that way.

## Verify

```bash
node tools/contract-test.mjs          # tool contract and output schema
node tools/client-contract-test.mjs   # client module, inject, slot, panel colors
node tools/notes-test.mjs             # note pipeline with a fake model
node tools/selftest.mjs   [BV id]     # Bilibili API and transcript assembly
node tools/asr-test.mjs   [BV id]     # real download and transcription
```

## Limits

- Cross-platform, but the speech environment has to be set up per machine; macOS and Linux need `pip`, not the bundled Windows python.
- Whisper mis-hears names and jargon; the note says so at the top.
- The download is a 360p video rather than bare audio, because anonymous Bilibili DASH audio tracks need a login.
- DSH must be running; this is a resident plugin.

## Uninstall

```bash
dsh plugin --profile <profile> remove dsh-bilibili-noter
```

Notes and transcripts stay where they are. The speech environment under `~/.dsh/bilibili-noter/asr` also stays; delete that directory yourself if you want it gone.

## Compatibility

- DSH tested on `0.2.1-rc.3`
- Node `>=22`
- macOS (arm64) / Windows x64; the plugin itself is platform-neutral — `curl` and the virtualenv layout are resolved per OS

## License

MIT. The packages under `vendor/` keep their own upstream MIT licenses.

---

# 中文版

把 B 站视频变成你 Obsidian 里的一篇结构化笔记 —— 粘贴一个 BV 号，得到一篇跟着视频本身讲解顺序写成的笔记。

`dsh-bilibili-noter` 是这条小工作流的内容半程：取视频、本地转写、读逐字稿、写笔记。落到 vault 的最后一步，交给 `vendor/` 下随仓库分发的两个 Obsidian 插件。

## 装之前先看

插件本身零 npm 依赖，装上面板就能开。**只有「转写」这一步要额外东西**，而且缺了会当面说清楚，不会静默失败：

| 需要 | 干什么用 | 从哪来 |
| --- | --- | --- |
| Python 3.10+ | 跑转写脚本 | Windows 用 DSH 自带的 `~/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/python/python.exe`；macOS / Linux 用 `python3` |
| `faster-whisper` 1.2.1 + `av` 15.1.0 + `ctranslate2` 4.8.3 | CPU 上的语音识别 | 一个虚拟环境，四条 `pip install`，见[语音识别](#语音识别) |
| `faster-whisper-small` 权重（约 460 MB） | 模型本体 | Hugging Face 快照，国内走 `hf-mirror.com` |
| `curl` | 下载 B 站匿名给的 360p 流 | Windows 10+、macOS、Linux 都自带 |
| 到 `bilibili.com`、`huggingface.co` 的网络 | 视频信息、媒体、模型 | — |

**不需要**：ffmpeg（faster-whisper 直接读 mp4）、B 站账号、其它 DSH 插件、任何构建步骤。

缺任何一项，面板会在你粘 BV 号之前就提示，任务也会指名缺的是哪个路径。

## 安装

两条路，按你希望 agent 帮你做多少来选。

### 装 bundle（推荐）

仓库里的 `bundle/` 就是一个 `dsh-bundle/v1` 配置包：主插件 + 两个 vendor Obsidian 插件、版本锁、逐步骤的安装流程、验收清单，以及这个插件踩过的所有坑。

```bash
git clone https://github.com/Aoligei43211/dsh-bilibili-noter.git
dsh plugin --profile <profile> add github:Aoligei43211/dsh-customizer   # 安装器
```

然后把文件夹交给 [dsh-customizer](https://github.com/Aoligei43211/dsh-customizer)，说：

> 装一下 `dsh-bilibili-noter/bundle` 这个包

它会预检版本、装进**新建的** `clone-*` profile（不覆盖你现有的）、按 tier 分批装、现场问你 `noteDir`，最后给一份人话回执。细节见 [`bundle/procedure.md`](bundle/procedure.md)。

### 直接装插件

```bash
dsh plugin --profile <profile> add github:Aoligei43211/dsh-bilibili-noter
```

不用配任何东西就能试：笔记落在 `~/Documents/B站视频笔记`（首次运行自动建）。要写进 Obsidian 库，再把 `cordis.patch.yml` 的 `noteDir` 改成库里的目录，重启 DSH。

### 从插件索引装

打开实验性插件里的**自定义插件索引**，进**发现**，添加这个索引源，然后点安装：

```
https://raw.githubusercontent.com/Aoligei43211/dsh-customizer/main/market/index.json
```


除此之外什么都不用：零 npm 依赖、不依赖别的 DSH 插件、不需要 ffmpeg。只有本地语音识别要一次性装环境，见[语音识别](#语音识别)。

## 流水线

五步，其中两步对你是可选的。

| 环节 | 谁来做 | 产物 |
| --- | --- | --- |
| 认出视频 | 本插件，B 站公开接口 | 标题、简介、时长、UP 主、章节、UP 主置顶评论 |
| 把语音变成文字 | 本地 faster-whisper | 带时间戳的逐字稿 |
| 整理成笔记 | 你的模型 | 摘要、知识地图、按视频顺序分的小节 |
| 写进 vault | 本插件，或 `vendor/dsh-obsidian` | 笔记，外加指向逐字稿的双链 |
| 管理仓库 | `vendor/dsh-obsidian-skills` | 给 agent 用的 Obsidian 技能 |

前三步只要本插件。后两步默认就是直接写文件，除非你装了随仓库分发的 Obsidian 插件。

## 整条工作流

粘贴一个 BV 号。插件下载 360p 流（只为取声），在本机跑 Whisper，把逐字稿写在同目录，再生成笔记。全程匿名：不登录 B 站、不上传音频、不依赖站方字幕 —— 而站方字幕对绝大多数视频本来就是空的。

```
BV 号 → 360p 下载 → 本地转写（视频转完即删） → 模型 → 笔记 + 逐字稿
```

笔记跟着视频走，不套模板：有 UP 主章节就用章节，没有就按逐字稿的讲解顺序切小节。笔记开头会标明来源是语音识别，因为人名可能听错。

## 配置

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `noteDir` | `~/Documents/B站视频笔记` | 笔记根目录；指向 Obsidian 库里的目录就能直接进库 |
| `transcriptDirName` | `字幕原始档` | 逐字稿子目录，位于 `noteDir` 下 |
| `asrPython` | `~/.dsh/bilibili-noter/asr/.venv/Scripts/python.exe`（Windows）/ `.../bin/python`（macOS、Linux） | 装了 faster-whisper 的 python |
| `asrModel` | `~/.dsh/bilibili-noter/asr/model` | Whisper 模型目录 |
| `asrDropMedia` | `true` | 转写完删掉下载的视频 |
| `mediaQuality` | `32` | 下载画质；32 是 360p，匿名可用里最低的带声音质 |
| `provider` / `model` | `null` | 模型路由；null 跟随 DSH 默认模型 |
| `writer` | `fs` | `fs` 直接写文件，`obsidian` 走 `dsh-obsidian` |

## 语音识别

一次性配置，约 460 MB 模型加一个虚拟环境。CPU 上转写速度约为音频时长的三分之一。

```powershell
$asr = "$env:USERPROFILE\.dsh\bilibili-noter\asr"
& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe" -m venv "$asr\.venv"
& "$asr\.venv\Scripts\python.exe" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub

$env:HF_ENDPOINT = 'https://hf-mirror.com'
$env:HF_HUB_DISABLE_XET = '1'
& "$asr\.venv\Scripts\python.exe" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# 把打印出来的快照目录复制成 $asr\model
```

macOS / Linux 把 `Scripts\python.exe` 换成 `bin/python` 即可：

```bash
asr="$HOME/.dsh/bilibili-noter/asr"
python3 -m venv "$asr/.venv"
"$asr/.venv/bin/python" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub
export HF_ENDPOINT='https://hf-mirror.com' HF_HUB_DISABLE_XET=1
"$asr/.venv/bin/python" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# 把打印出来的快照目录复制成 $asr/model
```

`ctranslate2` 的 macOS 轮子只有 arm64；Intel Mac 上需要降版本或换别的语音识别后端。

用 `node tools/asr-test.mjs` 验证：它会下载并转写一条短视频，端到端跑一遍。

## 随仓库分发的插件

`vendor/` 里是两个上游 MIT 包，原样搬运、未作修改，各自保留许可证。

| 目录 | 上游 | 为什么在这里 |
| --- | --- | --- |
| `dsh-obsidian` | mingzeng21 | 让 agent 直接读写 vault |
| `dsh-obsidian-skills` | stevenjj33 | 给 agent 用的 Obsidian 技能 |

只有当你希望 agent 用工具（而不是直接写文件）管理 vault 时才需要装。别装两遍：profile 里已经有 npm 版的同名包时，vendor 这份会撞 id。

```bash
dsh plugin --profile <profile> add link:<仓库路径>/vendor/dsh-obsidian
dsh plugin --profile <profile> add link:<仓库路径>/vendor/dsh-obsidian-skills
```

## 插件不做什么

不碰账号、不碰 Cookie、不取弹幕、不取普通评论、不看观看历史。它也不盯着你在干什么：没有窗口监听，没有后台轮询，只有你明确要求时才启动任务。它不覆盖已有笔记 —— 同一个 BV 号只处理一次，之后再来只会返回已经存在的那篇。

## 把环境一起搬走

[dsh-customizer](https://github.com/Aoligei43211/dsh-customizer) 是另一半：它把一套能用的 DSH 打包成可安装的 bundle，换机器时拿到的是同样的插件和同样的验收步骤，而不是一页命令清单。本仓库就是这么装起来的。

## 自检

```bash
node tools/contract-test.mjs          # 工具契约与输出 schema
node tools/client-contract-test.mjs   # 页面模块、inject、槽位、面板配色
node tools/notes-test.mjs             # 用假模型跑笔记流水线
node tools/selftest.mjs   [BV 号]     # B 站接口与逐字稿拼装
node tools/asr-test.mjs   [BV 号]     # 真实下载与转写
```

## 限制

- 跨平台，但语音环境得在每台机器上装一遍；macOS / Linux 用系统 python 建 venv，不走 Windows 自带的那个。
- Whisper 会听错人名和术语，笔记开头有标注。
- 下载的是 360p 视频而不是纯音频：匿名状态下 B 站 DASH 音轨需要登录。
- 需要 DSH 处于运行状态，这是常驻插件。

## 卸载

```bash
dsh plugin --profile <profile> remove dsh-bilibili-noter
```

笔记和逐字稿原样留在磁盘上。`~/.dsh/bilibili-noter/asr` 下的语音环境也不会删，想清理自己删那个目录。

## 兼容性

- DSH 在 `0.2.1-rc.3` 上测过
- Node `>=22`
- macOS（arm64）/ Windows x64；插件本体不依赖平台，`curl` 与虚拟环境布局按系统自动选择

## 许可

MIT。`vendor/` 下的两个包各自保留上游的 MIT 许可。
