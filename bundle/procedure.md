# 部署步骤

> 读者：接收方 Agent。每一步都有完成标准，做不到就不要进入下一步。

## 0. 读包

- 读 `bundle.json` / `manifest.json` / `plugins.lock.json`。
- 确认包内 `plugins/dsh-bilibili-noter/`、`plugins/dsh-obsidian/`、`plugins/dsh-obsidian-skills/` 三个目录都在。

**完成标准**

- [ ] 三个 JSON 能解析
- [ ] 三个插件目录都有 `package.json`

## 1. 预检

- 比对 `target.dsh` 与本机 DSH 版本（本包在 `0.2.1-rc.3` 上验证）。
- 确认操作系统与架构（Windows x64 / macOS / Linux 均可，插件本体跨平台；下载走 `curl`，语音环境 python 按平台取 `Scripts/python.exe` 或 `bin/python`）。
- 磁盘余量 ≥ 1 GB（模型约 460 MB + 虚拟环境）。

**完成标准**

- [ ] 版本、OS、磁盘三项都有明确结论
- [ ] 任何一项不满足就停止并报告

## 2. 语音识别环境（一次性）

主插件能装能跑，但没有这一步就转不出逐字稿。用 DSH 自带的 python：

```powershell
$asr = "$env:USERPROFILE\.dsh\bilibili-noter\asr"
& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\python\python.exe" -m venv "$asr\.venv"
& "$asr\.venv\Scripts\python.exe" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub

$env:HF_ENDPOINT = 'https://hf-mirror.com'
$env:HF_HUB_DISABLE_XET = '1'
& "$asr\.venv\Scripts\python.exe" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# 把打印出来的快照目录整个复制成 $asr\model
```

**完成标准**

- [ ] `$asr\.venv\Scripts\python.exe -c "import faster_whisper"` 不报错
- [ ] `$asr\model\model.bin` 存在（约 460 MB）

**非 Windows（macOS / Linux）等价命令**

```bash
asr="$HOME/.dsh/bilibili-noter/asr"
python3 -m venv "$asr/.venv"
"$asr/.venv/bin/python" -m pip install faster-whisper==1.2.1 av==15.1.0 ctranslate2==4.8.3 huggingface_hub

export HF_ENDPOINT='https://hf-mirror.com'
export HF_HUB_DISABLE_XET=1
"$asr/.venv/bin/python" -c "from huggingface_hub import snapshot_download as d; print(d('Systran/faster-whisper-small'))"
# 把打印出来的快照目录整个复制成 $asr/model
```

macOS 上 ctranslate2 只有 arm64 轮子；Intel Mac 需要 `pip install ctranslate2==4.4.0` 或改用其他 ASR 后端。
Apple Silicon 实测同样可用 CPU int8，速度约为音频时长的 1/3～1/2。

## 3. 安装（按 tier）

把 `plugins/` 下三个目录复制到稳定位置（不要从解压目录直接装，解压目录一删链接就断）：

```powershell
robocopy plugins "$env:USERPROFILE\.dsh\plugins" /E
```

然后按 `core` → `optional` 顺序装进目标 profile：

```powershell
dsh plugin --profile <profile> add link:%USERPROFILE%\.dsh\plugins\dsh-bilibili-noter
# 可选：Obsidian 支持
dsh plugin --profile <profile> add link:%USERPROFILE%\.dsh\plugins\dsh-obsidian
dsh plugin --profile <profile> add link:%USERPROFILE%\.dsh\plugins\dsh-obsidian-skills
```

**注意**：如果 profile 里已经从 npm 装过 `dsh-obsidian` / `dsh-obsidian-skills`，**跳过这两个 optional**，否则 id 冲突。

macOS / Linux 把上面三段换成（复制自己改 `<profile>`）：

```bash
mkdir -p "$HOME/.dsh/plugins"
cp -R plugins/* "$HOME/.dsh/plugins/"
dsh plugin --profile <profile> add link:$HOME/.dsh/plugins/dsh-bilibili-noter
dsh plugin --profile <profile> add link:$HOME/.dsh/plugins/dsh-obsidian
dsh plugin --profile <profile> add link:$HOME/.dsh/plugins/dsh-obsidian-skills
```

**完成标准**

- [ ] `dsh-bilibili-noter` 出现在 profile 的 `package.json` 依赖与 `dsh.profile.bundles` 里
- [ ] 每个包有 `name@version` + 状态；跳过的写入 `reason`

## 4. 配置

只并 `manifest.configOverrides`，不要整文件覆盖：

- `bilibili-noter.config.noteDir` —— **现场问用户**，通常是 `<Obsidian 仓库>/B站视频笔记`。留空不会报错，只会回落到 `<家目录>/Documents/B站视频笔记`（库外），所以这一步别省。Windows 路径写反斜杠，macOS / Linux 写正斜杠。
- `obsidian.config.vaultPath` —— 装了 `dsh-obsidian` 才需要，同样现场问。

**完成标准**

- [ ] `noteDir` 有值且目录可写
- [ ] 不属于本包的配置项未被改动

## 5. 验收

按 `verify.md` 执行。

**完成标准**

- [ ] 四项证据全过（optional 缺失不算失败）

## 6. 收尾

- 生成 `install-report.md`：装了什么、跳过什么、验收结论、回滚点。
- 回执用白话，不要贴 JSON。

**完成标准**

- [ ] 用户知道怎么用（粘贴 BV 号）、怎么回滚（重装同一份包 / 切回旧 profile）
