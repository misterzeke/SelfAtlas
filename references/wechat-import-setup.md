# 📥 微信聊天记录 · 安装与导入引导

> 用户说「导入微信聊天」「配置微信聊天导入」「微信聊天记录导出 / 语音转文字」时，按这份手册一步一步引导。
> 网页侧栏的「💬 导入微信聊天」按钮已经会检查状态；这里是你作为 Claude 接手时的完整流程。

## 原则（先读）

- 只处理**用户本人、自己登录**的微信账号；数据全程本机，不上传、不打印密钥 / wxid
- **装软件、下模型前必须先告诉用户要装什么、多大、为什么，等用户同意才跑**（npm 全局装 / pip venv / 下模型都不静默执行）
- 不能代用户做的步骤：`weflow-cli init` 要退出微信重新登录（交互式）、扫码；在终端里让用户自己跑（Claude Code 里可提示用户输入 `! weflow-cli init`）
- 先**只读检查**（`--version` / `check --json`），再动手；每一步做完回一句结果，别闷头跑
- 用户不想装 → 回退：用网页「导入文件」入口手动拖入已导出的聊天 md / zip（同样能进待整理）

## Step 0：状态检查（先做，别假设）

| 项 | 检查命令 / 入口 | 通过标准 |
|---|---|---|
| 网页侧 | 点侧栏「💬 导入微信聊天」 | 显示哪些项已就绪（调 `/api/wechat/status`） |
| Node | `node --version` | ≥ v22.13 |
| Python | `python --version` | ≥ 3.10 |
| weflow-cli | `weflow-cli --version` | 输出有版本号（本手册实测 1.37.0） |
| 本地环境 | `weflow-cli check --json` | `success: true`、`initialized: true` |
| 会话列表 | `weflow-cli sessions --json` | 能列 sessions |
| 语音（可选） | `ffmpeg -version`；venv 里有 faster-whisper 与 pilk | 都有才能本机转语音 |

> 按顺序跑；哪项没过就停在那一项，先让用户确认再装。

## Step 1：安装 weflow-cli

- 是什么：开源的本地微信聊天提取工具（CLI + MCP，支持微信 4.x）https://github.com/zhuobichen/weflow-cli
- 命令（先问用户同意）：

  ```bash
  npm i -g weflow-cli
  ```

- npm 慢 / 失败：`npm i -g weflow-cli --registry=https://registry.npmmirror.com`，或检查网络代理（本机代理端口 7897）
- 验证：`weflow-cli --version`

## Step 2：建独立 Python 环境

- 做什么：在 `~/.weflow-cli/venv` 建 venv，装 sqlcipher3 等只读读库依赖；不读微信、不碰数据
- 命令（先问用户同意）：

  ```bash
  weflow-cli setup --yes --non-interactive
  ```

- 验证：输出「完成」；`weflow-cli check --json` 里 `dependencies.required` 全为 true

## Step 3：初始化密钥（必须用户本人操作）

- 命令：`weflow-cli init`
  - 本机有多个微信账号时，先看 `weflow-cli init` 列出的账号，再跑 `weflow-cli init --account <wxid>`
- **必需动作**：先退出电脑版微信 → 再重新登录（登录那一瞬自动抓取密钥；最多等 2 分钟）
- 为什么不能代跑：`weflow-cli init` 是交互式的（等微信登录）；请在用户自己的终端执行（提示用 `! weflow-cli init`）
- 成功后验证：
  - `weflow-cli check --json` → `initialized: true`
  - `weflow-cli sessions --json` → 能列出会话
- 失败不要反复重试登录；把 `weflow-cli check --json` 输出给用户看，按报错处理

## Step 4：语音转文字（可选）

微信 4.x 语音有两种封装：
- `#!SILK_V3`（老格式）→ 需要 SILK 解码器（`pilk`，Windows 要编译环境）
- `#!OPUS_RAW_V1`（4.2.x 起）→ 本质是长度前缀 Opus 包 + Ogg 封装 + ffmpeg 解码（**需要 ffmpeg 在 PATH**）

**方案 A：weflow-cli 自带（faster-whisper）**

```bash
weflow-cli setup --yes --non-interactive --with-voice
```

- Windows 上 `pilk` 可能要 MSVC Build Tools 才能装；装失败见方案 B
- 首次转写会下载 Whisper 模型（默认 `small`）；网络慢时：

  ```powershell
  $env:HF_ENDPOINT = "https://hf-mirror.com"
  $env:HF_HUB_DISABLE_XET = "1"
  ```

- 转写：`weflow-cli chat-notes --transcribe-voice --dry-run`（只补语音转写，不调生成模型）
- 缓存：`output/.voice-cache`（按语音内容 md5，一次转写永久命中；断点续跑）

**方案 B：本机已有 SenseVoice（不用下模型，推荐）**

- 条件：本机有 `llama-funasr-sensevoice.exe` + `sensevoice-small-q8.gguf` + `fsmn-vad.gguf`（例如豆包 skill `vendor/sensevoice`）
- 用法：`llama-funasr-sensevoice.exe -m sensevoice-small-q8.gguf --vad fsmn-vad.gguf -a 16k单声道.wav`
- 只吃 16k 单声道 wav；OPUS_RAW_V1 可先封 Ogg 再用 ffmpeg 转到 16k；SILK 用 silk-decoder
- 无论哪种方案：转写稿一律标注「机器转写·未校对」，**不能当原话引用**

## Step 5：导出 + 转写 + 放进档案（网页一键 / 手动）

**网页一键版（推荐，环境就绪时）**

1. 点侧栏「💬 导入微信聊天」→「选择会话开始导入 →」
2. 搜索 / 选一个会话 → 勾选「语音转成文字」→「开始导出并导入」
3. 页面会显示进度（语音转写 N/M → 导出 → 填回 → 写日记）；完成后聊天记录存到 `imports/chats/YYYY-MM-DD_会话名/`，并自动写一条待整理日记
4. 回 Claude 说「整理待整理的原话」——它会先按 [chat-record-import.md](chat-record-import.md) **校对语音转写**（备份机器稿 → 改明显错字 → 存疑保留），再切片、分析分发

**手动版（网页不可用 / 想自己控制时）**

1. 列会话：`weflow-cli sessions --json`
2. 导出某个会话（md + 媒体）：

   ```bash
   weflow-cli export "<会话名或wxid>" md --media --full-images -o tmp/wechat-export-<名> --non-interactive
   ```

   - `--media` 对 HTML 导出不生效；要媒体请用 `md` 或 `json/txt/excel --media`
   - 产物：`<会话>.md` + `<talker>_assets/`（图片 / 文档 / 语音 WAV）
3. 有语音时：先转写（Step 4），再把转写文字填进 md——weflow 的 md 导出只留 `[语音原音频](…)` 链接，会把转写文字冲掉；可在链接上方补一行 `[语音转写·机器 · 未校对] …`
4. 放进 SelfAtlas 档案：
   - 把导出目录放进 `imports/chats/YYYY-MM-DD_会话名/`
   - 在当天 `diary/YYYY-MM-DD.md` 加一条摘要/原话 + `📎 原件：[聊天记录](../imports/chats/...)`，带 `<!-- km:web:new -->`（或直接用网页「导入文件」拖入 md）
   - 刷新网页：待整理徽章 +1
5. 整理：按 SKILL.md「启动检查」读原件；大聊天先切片（每片 ~6 万字、片间重叠 4 千字），再按人物 / 时间线 / 模式 / 情绪分发到各模块

## 排障速查

| 现象 | 处理 |
|---|---|
| `weflow-cli: command not found` | 重开终端；确认 npm 全局 bin 在 PATH |
| 多个微信账号 | `weflow-cli init` 列账号 → `weflow-cli init --account <wxid>` |
| `init` 一直等待 | 确认微信已退出再重新登录；登录时别同时做别的事 |
| 语音解码失败（OPUS_RAW_V1） | 装 ffmpeg；确认是 `#!OPUS_RAW_V1` 而不是 SILK；旧版是 `#!SILK_V3` |
| `pilk` 安装失败（Windows 编译） | 换方案 B SenseVoice；或装 MSVC Build Tools 后重跑 `setup --with-voice` |
| 导出没有图片/语音原音频 | 用 `md --media` 或 `json/txt/excel --media`，不要用 `html --media` |
| Whisper 模型下载慢/401 | 设 `HF_ENDPOINT`、`HF_HUB_DISABLE_XET=1`，或开代理 7897 |
| 不想装任何东西 | 网页「导入文件」手动拖入别人/别处已导出的 md / zip |

## 验证过的环境（2026-12-23 本机实测）

- Windows 11 · Node 22.22.2 · Python 3.12.8 · weflow-cli 1.37.0 · 微信 4.2.0.53
- 实测一次完整导出：会话 3047 条消息 / 226 条语音（OPUS_RAW_V1）→ SenseVoice 转写 226/226 成功
- 命令可能随 weflow-cli 版本变化，以 `weflow-cli --help` 为准
