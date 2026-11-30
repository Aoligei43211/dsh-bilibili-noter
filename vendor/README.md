# 本目录放的是「一起装」的第三方插件，原样搬运，不做修改。

两个插件都是 MIT 许可，源码与 LICENSE 一并保留：

| 目录 | 上游 | 作用 |
| --- | --- | --- |
| `dsh-obsidian/` | [mingzeng21/dsh-obsidian](https://github.com/mingzeng21/dsh-obsidian) | 让 agent 直接读写 Obsidian 仓库 |
| `dsh-obsidian-skills/` | [stevenjj33/dsh-obsidian-skills](https://github.com/stevenjj33/dsh-obsidian-skills) | Obsidian 相关的 agent 技能（Markdown、Bases、Canvas 等） |

## 为什么要放进来

`dsh-bilibili-noter` 负责「从 B 站把视频变成逐字稿和结构化笔记」，落盘的最后一公里交给
Obsidian 这两个插件更顺手：能直接建笔记、改 frontmatter、查双链、按 vault 结构整理。

所以这里把它们**随仓库一起分发**，让「B 站 → Obsidian」这条工作流装一个仓库就能跑通：

```powershell
# 从仓库根目录执行，把三个插件一起装进同一个 profile
dsh plugin --profile <你的 profile> add link:<仓库路径>
dsh plugin --profile <你的 profile> add link:<仓库路径>\vendor\dsh-obsidian
dsh plugin --profile <你的 profile> add link:<仓库路径>\vendor\dsh-obsidian-skills
```

装完重启 DSH。

> 这两个插件**不是必须的**：`dsh-bilibili-noter` 自己就能把笔记写成 `.md` 放进你指定的目录。
> 只有在你想让 agent 用 Obsidian 工具（而不是直接写文件）来管理 vault 时才需要它们。
>
> 如果你的 profile 里已经从 npm 装过同名包，**不要再用这里的 vendor 版本**，两者会撞 id。
