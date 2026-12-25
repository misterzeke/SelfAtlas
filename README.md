<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/cover.png" alt="SelfAtlas · 认识我自己" width="100%">
</p>

<p align="center">
  <strong>把散落的自己，慢慢收拢成一张地图。</strong><br>
  <sub>一个不挑 Agent 的自我认知地图 · 本地优先 · 所有记录都是你的 Markdown</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/AGENT%20SKILL-any%20agent-E0805C?style=for-the-badge&labelColor=2F2B28" alt="Agent Skill — any agent">
  <img src="https://img.shields.io/badge/LOCAL%20FIRST-your%20data%20stays%20yours-A7B5A0?style=for-the-badge&labelColor=2F2B28" alt="Local first">
  <img src="https://img.shields.io/badge/PLAIN%20MARKDOWN-no%20lock--in-8E9FB3?style=for-the-badge&labelColor=2F2B28" alt="Plain Markdown">
</p>

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 嘿，先认识一下

**SelfAtlas（认识我自己）** 是一份只属于你的自我认知地图。

它不替你下定义，也不给你打分。它做的事很朴素——把你说过的话、经历过的事、反复出现的模式，轻轻收进对应的抽屉里：今天为什么突然难过、这段关系里你在怕什么、遇到冲突时你习惯往哪儿躲、哪些事你以为自己变了其实还在原地……

你只管说。它负责记住，并把证据摆出来。

> 不是又一门「自我提升」课，更像一本会长大的手账。
> 你可以随时合上它，也可以半夜三点翻开它。
> 它不催你变好，只帮你看清：你现在，在哪里。

它不绑死任何一个工具：**Claude Code、Cursor、WorkBuddy、豆包、Codex……只要你的 Agent 能读本地文件、能按说明做事，就能用。** 本质是一套 `SKILL.md` + Markdown 文件夹，没有服务端，没有账号，没有锁。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 这本书里有什么

- 🪶 **原话优先**：你的话一字不改地留在 `diary/`，分析只是挂在旁边的注脚
- 🔍 **证据分级**：L1-L4，把「你亲口说的」和「我猜的」分开摆，不混着糊弄你
- 🧭 **多维归档**：情绪、关系、模式、价值观、矛盾、时间线……各回各家
- 🌱 **允许变化**：旧认知不删，归档进成长日志——人不是被覆盖的
- 🕯️ **随时回看**：跨会话状态、待整理提醒、本地网页版，想翻就翻

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 它怎么运转

```mermaid
flowchart LR
    A["🗣️ 你说的一段话"] --> B["📔 diary / 原话一字不改"]
    B --> C["🔍 分析 / 证据分级 · 情绪 · 模式"]
    C --> D["🗂️ modules / 人物 · 时间线 · 习惯 · 矛盾"]
    D --> E["🌱 成长日志 / 旧认知归档 · 新认知写入"]
    E -. "下次接着聊" .-> F["🧭 session-state / 跨会话找回状态"]
    F -.-> A
    classDef cream fill:#FAF6EF,stroke:#D9C8B4,color:#3A3633;
    classDef sage fill:#E7EEE4,stroke:#A7B5A0,color:#2F3A2C;
    classDef coral fill:#FBE7DD,stroke:#E0805C,color:#5A2C1B;
    classDef slate fill:#E7ECF2,stroke:#8E9FB3,color:#2B3745;
    class A,D coral;
    class B sage;
    class C,F slate;
    class E cream;
```

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 把它放进你的 Agent 里

> ⚠️ **先复制成你自己的一份再用**。原件是模板，你的日记和故事写进你自己的副本里。

```bash
git clone https://github.com/misterzeke/SelfAtlas.git
cp -r SelfAtlas my-self-atlas
```

然后看你用的是什么 Agent——放对地方，它就能自己找到 `SKILL.md`：

| 你的 Agent | 怎么放 | 怎么唤起 |
|---|---|---|
| **Claude Code** | 把 `my-self-atlas/` 放到 `~/.claude/skills/self-atlas/`（所有项目可用）或 `<项目>/.claude/skills/self-atlas/` | `/self-atlas`，或直接说「记一下我自己」 |
| **Cursor / 其他 IDE Agent** | 放进项目目录，例如 `skills/self-atlas/`；在项目规则里加一句「写日记 / 自我整理时读 `skills/self-atlas/SKILL.md`」 | 「先读 `skills/self-atlas/SKILL.md`，按它来」或「记一下我自己」 |
| **WorkBuddy / 豆包 / 支持技能导入的 Agent** | 用它的「导入技能 / 上传文件夹」入口导入 `my-self-atlas/`（或直接把文件夹交给它） | 「记一下我自己」「自我认知地图」 |
| **其他本地 Agent / 自己搭的** | 把整个 `my-self-atlas/` 放到它能读到的目录 | 「先读 `SKILL.md`，按里面的规则和引导来」 |

不用填表，也不用先看模块。

**第一次打开，大概长这样：**

```
你：记一下我自己
它：这是你的自我认知档案，现在还空着。想从哪条路开始？
    ① 说一件今天的事 / 一段回忆 / 一个念头（最推荐）
    ② 我从「核心问题清单」里挑一个最好回答的问题问你
    ③ 随便聊聊，不记录
你：① 今天……
它：我听到的是……要记下来吗？
你：嗯
它：记好了。原话放进 diary/2026-xx-xx.md，分析归到对应模块了。
```

下次直接说「记一下我自己」；想回顾就说「接着上次的」。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 网页版：看 + 记

在 `my-self-atlas/` 目录运行：

```bash
python scripts/serve_web.py --open
```

浏览器打开 `http://127.0.0.1:8765`。只用 Python 标准库，不联网，数据不出本机。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/web-diary.png" alt="SelfAtlas 网页版 · 日记页（演示数据）" width="100%">
</p>
<p align="center"><sub>📖 日记页：原话按时间排好，一眼看到今天记了什么（演示数据）</sub></p>

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/web-map.png" alt="SelfAtlas 网页版 · 认知地图（演示数据）" width="100%">
</p>
<p align="center"><sub>🗺️ 认知地图：点一个节点，打开对应档案（演示数据）</sub></p>

- **🎨 双主题**：侧栏一键切换「多巴胺 / 莫兰迪」，记住你的选择
- **✍️ 记一笔**：日期 / 地点 / 天气 / 情绪 + 原话 → 原话直接写进 `diary/YYYY-MM-DD.md`，一个标点不改
- **📥 导入文件**：PDF / Markdown / TXT / DOCX；原件存 `imports/`，提取预览后记进日记（待整理）
- **💬 导入微信聊天**：检查环境 → 选会话 → 导出 + 语音转写 + 存进 `imports/chats/` 并写一条待整理日记；不想装工具，也可以手动导入已导出的 md / zip
- **🔔 待整理提醒**：没挂 `📎 已整理` 的原话会亮起「待整理 N 条」，可一键复制整理指令
- **🗺️ 认知地图**：模块关系图，点节点打开对应档案
- **📖 日记 + 档案 + 全文搜索**：按时间回看原话，渲染所有 Markdown 模块
- **参数**：`--port 9000` 换端口 · `--root <目录>` 指定另一个档案目录

> 网页只负责「把原话落进日记」。想分析 / 分发模块，回到对话里说「接着上次的」或「帮我整理今天记的」——`SKILL.md` 里的「启动检查」会自动找出待整理的原话。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

<details>
<summary><strong>📦 翻开里面有什么（目录结构，点开看看）</strong></summary>

<br>

```text
SelfAtlas/
├── SKILL.md                      # 入口：规则、索引、记录流程、分析方法
├── README.md
├── correction-log.md             # 修正记录（"记错了"的事）
├── assets/                       # 封面 / 封底 / 分隔线 / 网页截图（README 用，SVG 为源文件）
├── scripts/
│   ├── serve_web.py              # 本地网页服务
│   └── wechat_voice_worker.py    # 微信语音转写 worker
├── references/
│   ├── wechat-import-setup.md    # 微信聊天记录 · 安装与导入引导
│   └── chat-record-import.md     # 聊天记录整理前：先校对语音转写
├── web/                          # 单页应用 + 设计系统 + logo
├── diary/
│   ├── README.md                 # 日记规范
│   └── YYYY-MM-DD.md             # 每天一篇，你自己用了才会生成
├── imports/                      # 导入文件的原件（用了「导入文件」才有）
└── modules/
    ├── 核心自我认知.md           # 模式 + 诚实边界
    ├── 核心价值观.md             # 价值观 + 决策启发式
    ├── 内部矛盾清单.md           # 内心拉扯的集中营
    ├── 黑暗面.md                 # 阴影记录
    ├── 原生家庭线索.md           # 家庭与成长背景
    ├── 人物档案.md               # 一人一档
    ├── 人生时间线.md             # 关键事件 + 关系网络
    ├── 说话习惯.md               # 用词 · 句式 · 语气画像
    ├── 成长日志.md               # 心路历程 + 认知更新
    ├── 爱好地图.md               # 爱好 · 追剧 · 音乐 · 游戏
    ├── 理想关系蓝图.md           # 向往的关系与家庭愿景
    ├── 路口指示牌.md             # 已知场景的应对清单
    ├── 情绪感知层.md             # 判断当下状态 → 调整回应深度
    ├── 自我诊断协议.md           # 面对新困境的 5 步法
    ├── 核心问题清单.md           # 最底层的几组问题
    ├── 自我肖像.md               # 可给别人看的完整画像
    ├── session-state.md          # 跨会话状态恢复
    └── 更新检查清单.md           # 记录时逐文件对着查
```

</details>

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/divider.svg" width="100%" alt="">
</p>

## 写在最后

- 所有文件都是普通 Markdown：想改就改，想备份就备份
- 建议给 `my-self-atlas/` 单独 `git init` 成一个**私有**仓库；想分享前，先确认里面没有你不愿意公开的内容
- 空模块会随着记录慢慢长出来——不用一次填满，也不必填得漂亮
- 今天不用把一生都想明白。说一句真话就够了，剩下的交给时间，和这张地图。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/misterzeke/SelfAtlas@144ecb5/assets/back-cover.png" alt="SelfAtlas · 封底" width="100%">
</p>
