# AI 语言课堂：部署、TTS 选型与推荐配置手册

> 适用范围：**AI Teacher JP-ZH（日语互动课堂 N5–N1 + 分级英语私教与雅思专项）**。  
> 本文所有端口、环境变量、音色 ID、显存与脚本路径均以仓库当前实现为准。

---

## 一、四种部署方式全指南

根据你的硬件条件、是否需要 GPU 语音、以及是否给他人共享使用，选择以下任一方式部署。

| 部署方式 | 适合人群 | 内置离线语音 | 本地 GPU 高拟真语音 | AI 课程 Harness CLI | 多人安全共享 |
| --- | --- | --- | --- | --- | --- |
| **1.1 Windows x64 便携包** | 个人零配置开箱即用 | 内置 CPU Kokoro / Melo / SenseVoice / HuBERT | 不内置（需源码版） | 无（网页端可用 AI 整课备课） | 不建议直接暴露 |
| **1.2 源码本地部署** | 开发者、RTX 独显用户、Harness 批处理 | 支持（自动拉取模型） | 支持 SBV2 / Fish S2-Pro / S1-mini / F5-TTS | 完整支持 | 配合 Cloudflare 方案 |
| **1.3 Docker / Linux 服务器** | 服务器常驻、主要使用云端 LLM/TTS | 可选外接内网语音节点 | 可选内网 GPU 节点 | 可在宿主机/容器运行 | 配合反向代理 / `ACCESS_CODE` |
| **1.4 Cloudflare Tunnel + Access** | 亲友 / 小班安全共享 | 复用老师电脑本机语音 | 复用老师电脑 GPU 语音 | 仅机主本机操作 | 官方推荐（密钥不离开服务端） |

---

### 1.1 Windows x64 免安装便携包（个人零配置首选）

1. **下载并校验安装包**
   从 [GitHub Releases](https://github.com/DaiYiZhi/AI-Teacher-Zh-Jp/releases/latest) 下载 `AI-Teacher-Zh-Jp-Windows-x64-<版本号>.zip` 及同名 `.sha256` 文件，在 PowerShell 中核对哈希：
   ```powershell
   CertUtil -hashfile .\AI-Teacher-Zh-Jp-Windows-x64-v2027.01.01.zip SHA256
   Get-Content .\AI-Teacher-Zh-Jp-Windows-x64-v2027.01.01.zip.sha256
   ```
   确认两行 64 位十六进制 SHA-256 完全一致。
2. **解压到可写目录**
   完整解压到非系统受保护的新目录（例如 `D:\AI-Classroom\`），**切勿在压缩包预览窗口中直接双击运行**，也不要放在 `C:\Program Files\`。
3. **一键启动**
   打开解压后的「语言课堂」文件夹，双击：
   - `启动日语课堂.cmd` → 自动打开 `http://127.0.0.1:3000/japanese`
   - `启动英语课堂.cmd` → 自动打开 `http://127.0.0.1:3000/english`
   - 两个课堂共用一套本机服务：Web 端口 `127.0.0.1:3000`，CPU 语音服务端口 `127.0.0.1:18765`。
4. **正确关闭服务**
   只关浏览器标签页不会退出后台服务。要彻底停止 Web、语音和可选 GPU 进程，请在「AI 语言课堂」控制窗口按 **Q**、点击控制窗口右上角 **×**，或双击同目录的 `关闭课堂.cmd`。
5. **升级前备份**
   保留旧目录中的以下数据，再解压新版到新目录（切勿直接覆盖运行中的旧目录）：
   - `state/ledger.json` 与 `state/lessons/`（日语艾宾浩斯 SRS 复习账本）
   - `web/data/`（若存在课堂汇总或已缓存 AI 课程）
   - 浏览器中导出的个人偏好/学习记录（同一地址 `http://127.0.0.1:3000` 下的 `localStorage` 会自动保留）

---

### 1.2 源码本地部署（Windows / macOS / Linux · GPU 语音与 Harness 完整能力）

#### 1) 安装基础依赖
- **Node.js 22 或 24** 与 **pnpm**：
  ```powershell
  cd OpenMAIC
  pnpm install
  ```
- **Python 3.11–3.13**，初始化本机 CPU 语音环境与基础模型（自动下载并校验 SenseVoiceSmall INT8、Japanese HuBERT Q4 音素打分模型、MeloTTS 中文模型到 `OpenMAIC/data/japanese-speech/models/`）：
  ```powershell
  python speech/manage.py setup
  python speech/manage.py check
  ```
  `check` 会用真实中日语音验证转写、朗读和促音（`っ`）音素比对是否正常。

#### 2) 安装 Kokoro-82M 神经语音权重（推荐必装）
将以下文件放到仓库根目录的 `data/kokoro/`：
- `kokoro-v1.0.int8.onnx`（CPU 极速推荐，8 中文 + 5 日语男女声线）
- `voices-v1.0.bin`
- （可选）`kokoro-v1.0.fp16.onnx`（GPU FP16 推理用）

权重来源：`thewh1teagle/kokoro-onnx` 的 `model-files-v1.0` Release。

#### 3) （可选）启用本机 NVIDIA GPU 高拟真语音与零样本克隆
若配备 NVIDIA 独显（建议 6GB+ 显存），`OpenMAIC/speech/clone_server.py` 会在 `127.0.0.1:18766` 提供统一 GPU 语音网关（S2-Pro 内部调用 `llama-server` 监听 `127.0.0.1:18767`），并在 `启动日语课堂.cmd` 启动时自动拉起。

推荐模型目录结构（位于仓库根目录，已在 `.gitignore` 中忽略，不会误提交）：

```text
data/
├── kokoro/
│   ├── kokoro-v1.0.int8.onnx
│   ├── kokoro-v1.0.fp16.onnx      # 可选，GPU FP16
│   └── voices-v1.0.bin
├── voice_clone/
│   ├── env/                       # PyTorch CUDA 虚拟环境
│   ├── llama-cpp/                 # S2-Pro 所需 llama-server（可选）
│   └── models/
│       ├── style-bert-vits2/      # 含 bert/deberta-v2-large-japanese-char-wwm 和 voices/
│       ├── s2-pro-gguf/           # Fish S2-Pro Q4_K_M / Q5_K_M / Q6_K GGUF + mmproj
│       ├── openaudio-s1-mini/     # Fish Audio OpenAudio S1-mini
│       └── F5-TTS/                # F5-TTS v1 Base
└── voice_ref/                     # 自定义零样本克隆参考音（5–8 秒干声）
```

如需添加自定义克隆参考音频，使用内置裁切脚本生成 5–8 秒干净参考片段：

```powershell
python OpenMAIC\speech\trim_voice_ref.py your_audio.mp3 `
  --out-dir data\voice_ref `
  --id my_voice `
  --name "自定义克隆音色" `
  --ref-text "参考音频对应的精确文字" `
  --start 2.65 --end 8.25
```

> 个人参考音频只留在本地 `data/voice_ref/`，请勿上传公开仓库或打包转发。

#### 4) 配置 LLM 对话与备课模型
支持两种方式（二选一或配合使用）：
- **浏览器界面配置**：启动后打开右上角「课堂设置 → 模型设置」，填入你自己的 API Key、Base URL 与模型 ID（仅保存在当前浏览器，英语与日语各自独立）。
- **服务端环境变量配置**：复制 `OpenMAIC/.env.example` 为 `OpenMAIC/.env.local`，按需填写：
  ```dotenv
  DEFAULT_MODEL=openai:gpt-5.5
  OPENAI_API_KEY=your-key
  # 或 QWEN_API_KEY / DEEPSEEK_API_KEY / GOOGLE_API_KEY / ANTHROPIC_API_KEY / MINIMAX_API_KEY 等

  # 若使用本地 Ollama / Lemonade 等局域网或本机模型服务，必须开启：
  # ALLOW_LOCAL_NETWORKS=true
  # OLLAMA_BASE_URL=http://localhost:11434/v1
  # OLLAMA_MODELS=qwen2.5,llama3.3
  ```

#### 5) 启动课堂与运行 AI 课程生成 Harness
- **启动网页课堂**：双击 `OpenMAIC/启动日语课堂.cmd`（或 `启动英语课堂.cmd`），或命令行运行 `python speech/manage.py start`。
- **网页端 Harness 整课生成**：
  - 大课讲堂 `/japanese/lecture` → 点击「课堂准备 → 生成 AI 课程」（使用 Phase 1+2 动态三课型拓扑与三级门禁校验，并展示评分卡摘要）。
  - 一对一私教 `/japanese` → `owner` 模式下会自动加载同源编译后的 AI 课程产物。
- **离线 CLI Harness 体检与生成**：
  ```powershell
  # 体检全课库 260 单元 / 520 讲词性均衡、单语法薄讲与双语体分布
  pnpm --dir OpenMAIC harness:jp audit-partition

  # 对磁盘已缓存的课程打分并输出 HTML 诊断报告
  pnpm --dir OpenMAIC harness:jp audit-cached --report ../output/jp-harness-report.html

  # 单讲端到端 AI 生成（带断点续跑与三级门禁）
  pnpm --dir OpenMAIC harness:jp generate --unit N4-01 --part 1
  ```
- **维护者重新打包 Windows 便携 ZIP**：
  在已配置 Python 3.13 语音虚拟环境、Node 依赖和 MSVC x64 可分发运行库的 Windows 机器上执行：
  ```powershell
  cd OpenMAIC
  .\data\japanese-speech\venv\Scripts\python.exe speech\package_windows.py --output ..\release\AI-Teacher-Zh-Jp-Windows-x64-<版本>.zip
  ```

---

### 1.3 Docker / Linux 服务器部署（Web 容器 + 云端或内网语音）

1. 在 `OpenMAIC/` 目录复制配置模板：
   ```bash
   cd OpenMAIC
   cp .env.example .env.local
   ```
2. 编辑 `.env.local`，填入 LLM 与云端 TTS 密钥，并按公网安全要求设置访问密码：
   ```dotenv
   DEFAULT_MODEL=qwen:qwen-plus
   QWEN_API_KEY=your-key
   TTS_DOUBAO_API_KEY=your-key

   # 强烈建议设置 >= 16 位随机访问码
   ACCESS_CODE=replace-with-a-long-random-code-16plus
   # 若位于 Nginx / Caddy / Cloudflare 等可信反向代理之后，开启以启用限流：
   TRUST_PROXY_HEADERS=true

   # 仅在纯 HTTP 局域网（无 TLS）下访问且需要 Safari 正常保存 cookie 时设为 0：
   # COOKIE_SECURE=0
   ```
3. 启动容器：
   ```bash
   # 基础 Web 模式
   docker compose up -d --build

   # 可选：同时启用 PostgreSQL 持久化
   docker compose --profile server-persistence up -d --build

   # 可选：同时启用隔离的 MP4 导出渲染服务（需要 8 GiB RAM）
   docker compose --profile video-export up -d --build
   ```
4. **（可选）外接宿主机或内网 GPU/CPU 语音节点**：
   若另有一台机器运行 `speech/server.py`，可在 `.env.local` 中指向该内网地址：
   ```dotenv
   ALLOW_LOCAL_NETWORKS=true
   JAPANESE_SPEECH_URL=http://192.168.1.50:18765/v1
   ASR_FUNASR_BASE_URL=http://192.168.1.50:18765/v1
   ASR_FUNASR_MODELS=sensevoice
   ```
   > 切勿在公网无隔离服务器上随意开启 `ALLOW_LOCAL_NETWORKS=true`，更不要把 `18765` / `18766` / `18767` 直接映射到公网。

---

### 1.4 亲友 / 小班共享课堂安全部署（Cloudflare Tunnel + Access）

当你希望朋友在自己设备上访问你的课堂（使用你统一配置的 AI 与 TTS，同时不泄露明文 API Key、不污染你个人的 SRS 账本）时，按以下方式配置：

1. 在 `OpenMAIC/.env.local` 中添加（**生产构建前**必须设置）：
   ```dotenv
   TEACHER_PUBLIC_HOST=example.com
   TEACHER_ACCESS_ISSUER=https://your-team.cloudflareaccess.com
   TEACHER_ACCESS_AUD=your-application-aud
   ```
2. **Cloudflare Tunnel 路由规则**：
   - 路径正则：`^/ai/teacher(/.*)?$`
   - 转发目标：`http://127.0.0.1:3000`（保留原始路径）
   - **安全红线**：不要转发根路径 `/`、不要转发 `/teacher-admin`、不要暴露 `18765` / `18766` / `18767` 端口到公网。
3. **Cloudflare Access 自托管应用**：
   - 应用路径：`ai/teacher`（覆盖全部子路径）
   - 允许策略：只添加学员的真实登录邮箱。
4. **管理共享密钥与音色**：
   仅在运行课堂的**本机**打开 `http://127.0.0.1:3000/teacher-admin`：
   - 英语与日语可分别配置共享 LLM 与共享 TTS（支持本机 SBV2 / Fish / F5 / Kokoro，也支持云端 API）。
   - 共享密钥加密保存在 `OpenMAIC/data/teacher/classroom.sqlite`，对应解密密钥在同目录 `classroom.sqlite.key`；请妥善备份并**切勿打包分发或提交到 Git**。
   - 学员入口为 `/ai/teacher/japanese`、`/ai/teacher/japanese/lecture`、`/ai/teacher/japanese/exercises`、`/ai/teacher/english`。共享日语课堂固定从 N5-01 起自由选课，不会读写机主 SRS 账本。

---

## 二、如何挑选适合语言学习的 TTS（五大评估维度）

语言学习对 TTS 的要求和有声书、短视频配音完全不同。选型时请按以下 5 个维度权衡：

### 2.1 日语高低重音（Pitch Accent）与特殊拍清晰度
日语跟读最怕两件事：**重音核错位**（例如「雨」vs「飴」、「橋」vs「箸」含糊不清）和**特殊拍吞音**（促音 `っ`、拨音 `ん`、长音 `ー` 被压缩吞掉）。
- **结论**：日语示范优先选**原生针对日语高低重音训练的引擎**（如带 DeBERTa 韵律预测的 `Style-Bert-VITS2` JP-Extra、云端 `Azure Neural` 日语声线，或 `Kokoro-82M` 日语原生声线），而不是纯中文/欧美语音硬读日语假名。

### 2.2 8GB 显存「单重型引擎互斥槽位」黄金法则（避开 10–15 秒切声卡顿）
本机 GPU 语音调度器（`HeavyGpuManager`）把本地模型分成两档：
- **重型互斥槽位（同一时刻只能驻留 1 个）**：
  - `Style-Bert-VITS2 (sbv2:*)`：约 **2.0 GB** 显存
  - `Fish OpenAudio S1-mini (fish:*)`：约 **3.5 GB** 显存
  - `Fish S2-Pro GGUF (s2pro:*)`：约 **5.1–6.1 GB** 显存（`Q4_K_M` ~5.1G / `Q5_K_M` ~5.5G / `Q6_K` ~6.1G）
- **轻量共存引擎（不抢重型槽位）**：
  - `Kokoro-82M`（FP16 显存约 415 MB，INT8 纯 CPU）
  - `F5-TTS v1 Base`（显存约 750 MB，可与 SBV2、Fish S1-mini 共存）
  - `MeloTTS` / `OpenJTalk`（纯 CPU）

> **绝对避坑**：在**双语混合讲解**模式下，**千万不要**给中文和日语分配**两个不同的重型引擎**（例如中文选 `Fish S2-Pro` + 日语选 `SBV2`），否则每切换一次中/日语都会触发 10–15 秒的模型卸载与重载！  
> **正确做法**（三选一）：
> 1. **日语重型 + 中文轻量**：`sbv2:jvnv_f1`（日）+ `f5:zh_female` 或 `zf_xiaoxiao`（中）——零换模，显存不到 3 GB。
> 2. **中日共享同一个多语种重型模型**：中文和日语都选 `s2pro:q5_k_m:zh_female`（或都选 `fish:zh_female`）——零换模，音色 100% 统一。
> 3. **全日语授课模式（`ja_only`）+ 实时中文字幕**：只激活日语引擎，彻底省去中文合成延迟，沉浸感最好。

### 2.3 中日同形汉字防误读与孤立假名防拖音
- **汉字防误读**：使用跨语种/多语种模型（如 Fish、豆包、Qwen）朗读日语时，建议保持开启 **`jaKanjiToKana`（汉字转假名再送合成）**，避免「手紙」「勉強」「大丈夫」等词被按中文读音念出来。屏幕板书仍保留原汉字。
- **孤立单字防拖音**：部分自回归云端模型读单个假名（如「あ」「ん」）或中文单字容易拉长音。课堂已内置两层保护：
  - 使用 `qwen-tts` 遇到孤立单假名/单字时自动切给本机 `Kokoro` 短暂代读；
  - 浏览器按字符长度与语速检测音频时长，若明显过长会自动重合成一次或中断实时流。

### 2.4 教学耐听度与克制语调（`calmTone`）
一节 60 分钟的日语课要听数百句示范与讲解。过于夸张的二次元声线、播音腔大起伏或戏剧化喘息在 10 分钟后就会让人疲劳。建议保持开启 **`calmTone`（平实克制语调）**，日语优先挑选东京标准教学/自然日常声线（如 `sbv2:jvnv_f1`、`sbv2:rikka_cool`、`sbv2:real_calm`）。

### 2.5 延迟、隐私与开源/商用授权红线
- **实时问答 / 跟读提示**：追求首段 `< 400–600 ms` 返回（`Kokoro`、`SBV2`、`Qwen3-TTS Flash Realtime`、`MiniMax Turbo`）。
- **大课整课播放 / 英语整卷听力**：支持预烘焙缓存与本地 WAV 导出，可承受更高拟真度引擎（`Fish S2-Pro`、`MiniMax HD`、`Doubao Seed-TTS 3.0`）。
- **隐私要求**：未同意发送文本给外部服务商时，务必使用本地 CPU/GPU 引擎（数据完全不离本机）。
- **授权红线**：

| 引擎 / 权重 | 许可类型说明 | 商用建议 |
| --- | --- | --- |
| **Kokoro-82M** (`hexgrad`) | Apache-2.0（`kokoro-onnx` MIT） | 可放心用于个人与商业部署 |
| **MeloTTS / SenseVoice / HuBERT** | 开源权重（具体以各模型随附许可为准） | 分发时保留 `licenses/` 声明 |
| **Fish S2-Pro / Fish OpenAudio S1-mini / F5-TTS** | 所用权重存在非商业限制 | 仅限个人学习/研究；**商用前须单独确认授权** |
| **Style-Bert-VITS2 声线包** | 按各声音创作者授权协议 | 个人学习使用；商用或公开二次分发前逐包核对 |
| **云端 API（豆包/百炼/MiniMax/Azure/OpenAI/ElevenLabs）** | 商业服务条款 | 适合正式产品与稳定多人并发 |

---

## 三、全引擎横向对比与分场景推荐清单

### 3.1 支持引擎横向对比表

| 引擎 / 服务商 | 部署形态 | 显存 / 资源 | 采样率 | 日语重音 | 中文讲解 | 跨语种同人 | 典型特点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Kokoro-82M INT8** | 本地 CPU | 极低（无需显卡） | 24 kHz | 良好 | 良好 | 否（可配对） | 零成本离线主力，便携包内置 8 中 + 5 日声线 |
| **MeloTTS** | 本地 CPU | 极低 | 44.1 kHz | 仅中文 | 良好 | 否 | 离线中文兜底 |
| **Style-Bert-VITS2** | 本地 GPU | ~2.0 GB | 44.1 kHz | **极佳（JP-Extra）** | 不支持 | 否（配 F5/Kokoro） | 11 套精选东京/真人教学声线，极速出音 |
| **F5-TTS v1 Base** | 本地 GPU | ~0.75 GB | 24 kHz | 较弱 | **优秀** | 英语/中文佳 | 轻量可共存，常作 SBV2 中文搭档与长篇英语听力 |
| **Fish S1-mini** | 本地 GPU | ~3.5 GB | 44.1 kHz | 良好 | **极佳** | **是 + 克隆** | 44.1 kHz 拟人均衡，8G 显存宽裕 |
| **Fish S2-Pro (`Q4_K_M` / `Q5_K_M` / `Q6_K`)** | 本地 GPU | ~5.1 / 5.5 / 6.1 GB | 44.1 kHz | 优秀 | **极佳** | **是 + 克隆** | 本地旗舰量化，自动回收轻量显存防爆 |
| **VoxCPM2 (`voxcpm-tts`)** | 本地 OpenAI 兼容 | 视部署 | 视部署 | 良好 | 优秀 | 视模型 | 接入 `http://127.0.0.1:8000` 自建服务 |
| **豆包 TTS 3.0 (`doubao-tts`)** | 云端 API | 无 | 高清 | 优秀 | **极佳** | **是（多语种 3.0）** | 国内双语同人教学首选，支持音色复刻 2.0 |
| **Qwen3-TTS (`qwen-tts`)** | 云端 API | 无 | 高清 | 良好 | **极佳** | 是（含小野杏 `Ono Anna`） | `realtime` 流式 ~380ms，支持 `qwen3-tts-vc` 复刻 |
| **MiniMax (`minimax-tts`)** | 云端 API | 无 | 高清 | 良好 | **极佳** | 是 | `speech-2.8-hd` / `turbo`，表现力强 |
| **MOSS TTS 2.0 (`moss-tts`)** | 云端 API | 无 | 高清 | 良好 | **极佳** | 是 | `moss-tts-2.0-flash-preview` / `pro-preview`，支持 `[pause Ns]` 停顿与公开/私有 `voice_id` 同步 |
| **Azure TTS (`azure-tts`)** | 云端 API | 无 | 高清 | **极佳** | **极佳** | 需分语言选声 | 考级标准音、稳定高可用、企业级商用首选 |
| **OpenAI TTS (`openai-tts`)** | 云端 API | 无 | 高清 | 良好 | 良好 | 是 | `gpt-4o-mini-tts`（`marin`/`cedar`）英语极佳 |
| **ElevenLabs (`elevenlabs-tts`)** | 云端 API | 无 | 高清 | 良好 | 良好 | 是 | 欧美自然语调与表现力极强，成本较高 |
| **GLM TTS (`glm-tts`)** | 云端 API | 无 | 标准 | 仅中文为主 | 良好 | 否 | 适合中文讲解场景 |

### 3.2 「抄作业」最佳推荐组合

#### 方案 A：无独显轻薄本 / 纯离线 / 便携版开箱即用
- **engine**：`local`（Kokoro-82M INT8）
- **女声推荐**：日语 `jf_alpha`（清亮标准）或 `jf_tebukuro`（温润沉稳） + 中文 `zf_xiaoxiao`（晓晓）
- **男声推荐**：日语 `jm_kumo`（沉稳清晰） + 中文 `zm_yunxi`（云希）
- **优点**：0 显存、0 费用、100% 离线、切换秒响。

#### 方案 B：6GB–8GB 独显笔记本 · 日语学习最推荐（母语重音天花板）
- **授课模式 1（沉浸首选）**：**全日语授课（`ja_only`）+ 实时中文字幕**，日语选 `sbv2:jvnv_f1`（标准东京女师）或 `sbv2:real_calm`（去二次元温和真人）或 `sbv2:rikka_cool`（冷静知性）或 `sbv2:jvnv_m1`（沉稳男师）。
- **授课模式 2（双语讲解）**：日语 `sbv2:jvnv_f1` + 中文 `f5:zh_female`（显存合计约 **2.8 GB**，零换模延迟，中日语调各自最正）。
- **优点**：日语高低重音和促音/拨音是本机引擎中最适合跟读模仿的一档，出音快、久听不累。

#### 方案 C：8GB 独显 · 双语「同一位老师」声线与克隆首选
- **均衡甜点**：中文与日语同时选 **`s2pro:q5_k_m:zh_female`**（约 5.5 GB 显存；男声用 `zh_male`）。
- **显存吃紧（开着浏览器/其他 GPU 软件防爆）**：改选 **`s2pro:q4_k_m:zh_female`**（约 5.1 GB）。
- **轻快稳定备选**：**`fish:zh_female`**（OpenAudio S1-mini，约 3.5 GB 显存，与 F5 共存空间充裕）。

#### 方案 D：12GB+ 独显台式机满血档
- **双语同人满血**：中文与日语同时选 **`s2pro:q6_k:zh_female`**（约 6.1 GB），画质/音质上限最高。
- **母语日语极致**：仍推荐方案 B（`SBV2` + `F5-TTS`），日语发音准确度更高且响应更快。

#### 方案 E：无显卡 / Docker 服务器 / 小班共享课堂（云端 API 推荐）
1. **国内综合首选（双语同人）**：**豆包 TTS 3.0（`doubao-tts`）**，模型 `seed-tts-3.0`，推荐音色：
   - `multi_female_tuanzi_v3_uranus_bigtts`（团子 3.0，柔和自然）
   - `multi_female_yingyujiaoxue_v3_uranus_bigtts`（Tina 老师 3.0，教学吐字清晰）
   - `multi_female_xinwenjieshuonv_v3_uranus_bigtts`（新闻解说女声 3.0，沉稳克制）
2. **国内低延迟实时对话 / 复刻**：**阿里云百炼 Qwen3-TTS（`qwen-tts`）**，模型 `qwen3-tts-flash-realtime`（约 380 ms 延迟），日语预设 `Ono Anna`（小野杏），中文推荐 `Cherry` / `Serena` / `Ethan` / `Elias`（墨讲师）。
3. **表现力均衡**：**MiniMax（`minimax-tts`）**，`speech-2.8-hd`（整课精听）或 `speech-2.8-turbo`（实时互动）。
4. **考级标准音 / 海外与企业商用**：**Azure Neural TTS（`azure-tts`）**，中/日/英三语均稳定标准。

#### 方案 F：英语私教与雅思听力推荐
- **本机自动分级调度**（在「TTS 设置」关闭「英语课堂使用当前 TTS」后选择「自动」）：
  - 单词与短句 → CPU `Kokoro`（秒出）
  - 对话 → 优先 `F5-TTS`
  - 330 词以内听力 → 优先 `Fish S2-Pro`，其次 `Fish S1-mini`
  - 超长听力（>330 词）→ 优先 `F5-TTS`，避免等待过久
- **云端推荐**：**OpenAI `gpt-4o-mini-tts`**（推荐 `marin`、`cedar`）、**Azure Neural TTS** 或 **ElevenLabs**。

---

## 四、常见故障排查速查

| 现象 | 原因 | 解决方法 |
| --- | --- | --- |
| 启动提示端口 `3000` 或 `18765` 被占用 | 上一次服务未退出或其他程序占用了端口 | 双击 `关闭课堂.cmd`；若仍占用，用 `netstat -ano` 查出对应 PID 并确认退出 |
| 切换中/日语时每句话要卡 10–15 秒 | 双语模式下中/日分别选了两个**不同**的重型 GPU 引擎 | 改成 `SBV2 + F5-TTS/Kokoro`，或双语统一用同一个 `s2pro:q5_k_m:*` / `fish:*` |
| `Fish S2-Pro` 爆显存（OOM）或明显变慢 | 8GB 卡后台有其他程序占用了显存 | 切换到 `Q4_K_M` 档（约 5.1G），或改用 `Fish S1-mini`（~3.5G）/ `SBV2`（~2.0G） |
| 日语汉字被读成中文发音 | 跨语种模型未开启汉字转假名 | 在「课堂设置 → 音色语速」中确认开启 `jaKanjiToKana`；或换原生 `SBV2` / `Kokoro` |
| 云端 Qwen 读单假名突然变成别的声线 | 正常保护机制 | 为防自回归拖音，孤立假名/中文单字会自动用本机 Kokoro 代读 |
| 英语参考音试听卡顿或报错无权限 | 安装目录不可写 | 升级到最新便携版（Windows 会自动回退到 `%LOCALAPPDATA%\OpenMAIC\english-prompts`） |
| 局域网 HTTP 访问时 Safari 登录状态丢失 | 生产模式默认 Cookie 带 `Secure` 标记 | 仅在可信内网纯 HTTP 部署的 `.env.local` 中设置 `COOKIE_SECURE=0` 并重启 |
| Docker/本机无法调用 Ollama 或局域网 TTS | SSRF 安全防护拦截私有地址 | 在 `.env.local` 中设置 `ALLOW_LOCAL_NETWORKS=true` 并重启（公网部署禁止开启） |
