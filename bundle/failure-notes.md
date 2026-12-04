# 避坑指南

## 本包特有的坑

1. **没装语音环境 = 核心功能不可用。**
   主插件本身能加载、面板能开，但一跑任务就会报「本机语音识别环境没装好」。这是 `procedure.md` 第 2 步，别跳过。
   判断依据：`noter.log` 里写着 `asrReady=false`。

2. **`noteDir` 留空不再让插件停用，但笔记不会进 Obsidian 库。**
   留空时回落到 `<家目录>/Documents/B站视频笔记` 并自动建目录，功能全通，只是笔记落在库外。要让笔记进库，还是得现场问出库内目录并写上。
   （2.0.0 之前的版本是直接报「noteDir 不能为空」并停用自己——不会拖垮宿主。）

3. **vendor 的 Obsidian 插件不要和 npm 版同时装。**
   `dsh-obsidian` / `dsh-obsidian-skills` 的 loader id 是写死的，装两份会撞。profile 里已经有就先卸载旧的，或直接跳过 vendor 这两个。

4. **从解压目录直接 `link:` 会断。**
   先把 `plugins/` 复制到 `~/.dsh/plugins/`，再对复制后的路径 `link:`。解压目录删掉后，链接就指向不存在的路径。

5. **终端里看到中文乱码不代表文件坏了。**
   Windows 控制台按 GBK 解码 UTF-8 会显示 `B绔欒棰戠瑪璁?` 这种。用 UTF-8 读取或直接在编辑器里看。

6. **改了仓库的 `cordis.patch.yml` 之后别 `git pull`。**
   `noteDir` 那一行在仓库文件里，拉取会覆盖你的本地修改。更好的做法：装好之后把配置写进 profile 的 `cordis.patch.yml`。

## 通用坑

- **版本线漂移**：本包在 `0.2.1-rc.3` 上验证；跨 minor 版本装插件可能撞 `engines.dsh`，或装上了但界面不渲染（包已装 ≠ 界面已显示）。
- **加载失败是 fatal**：DSH 对插件加载期异常是整进程退出。本插件已经把所有初始化错误兜住（只停用自己），但如果改代码，别把 `try/catch` 拿掉。
- **改代码必须重启 DSH**：插件模块有缓存，改文件不会热更。
- **凭据不在包里**：模型 Key、账号一律不随包走，接收方自己登录。

## 可选项说明

`dsh-obsidian` 与 `dsh-obsidian-skills` 是 optional：装不上就跳过，主插件照样能把笔记写成 `.md` 放进目录。
只有需要 agent 用 Obsidian 工具（而不是直接写文件）管理 vault 时才值得装。
