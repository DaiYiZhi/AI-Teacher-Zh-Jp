# AI Teacher JP-ZH（中日双语 AI 日语互动课堂 + JLPT N5–N1 艾宾浩斯 SRS）

面向中文母语者的本地化中日双语 AI 日语私教系统，结合 **四层 JLPT 课程与艾宾浩斯 SRS 账本** 与定制版 **OpenMAIC `/japanese` 实时语音互动课堂**。

---

## 核心特性

1. **四层 JLPT N5–N1 课程与艾宾浩斯调度架构**
   - `curriculum/`：内置 **261 个主题分片单元**（`N5-00` 变形基础块 + `N5-01`..`N1-99` 共 260 单元，索引 11,149 条词/语法/汉字）与精编 N5/N4 第 1 课 AI 教学课纲。
   - `tools/srs.py`：零依赖精确艾宾浩斯调度脚本（`[1, 2, 4, 7, 15, 30, 60, 120]` 天阶梯、单课限流防雪崩、自动 Leech 薄弱点升降与野生词捕获）。
   - `AGENTS.md` + `agents/` + `.agents/skills/jp-teacher-session/`：支持 Agent 课前调度 / 课中 7 阶段自适应教学 / 课后自动归档。
2. **定制版 OpenMAIC `/japanese` 实时互动课堂**
   - N5、N4 默认在汉字上方标注假名并按词留白，N5 还在词下显示罗马音。课堂顶部可单独开关各项辅助，浏览器按级别保存偏好。读音题提交后显示注音。词界和读音优先结合课本标注与本机 OpenJTalk，语音服务离线时使用已有读音和浏览器分词。
   - 每节目标 60 分钟，JLPT 教学单元通常 2 课，主题密集时自动增开。按实际学习时间与答题表现调节讲练，分课保存进度。
   - 接入 261 单元 JLPT 课库与 SRS 到期复习简报，支持自由切换单元、导入外部 `.md`/`.docx` 课纲与三维度及格放行判定（`PASS` / `CONDITIONAL_PASS` / `HOLD`）。
   - 全例句支持本机 CPU **HuBERT 日语音素级跟读打分**（精确标出促音 `っ`、拨音 `ん` 漏读与替换差异）与 **SenseVoice** 中日语音转写。
3. **内置离线语音引擎 + 中日音色配对台（零额外软件）**
   - `OpenMAIC/speech/`：内置 **Kokoro-82M INT8**（8 中文男女声线 + 5 日语男女声线 + 实时跨语种声线融合）、**MeloTTS** 中文、**SenseVoice** 识别与 **HuBERT** 音素打分，兼容 OpenMAIC Lemonade TTS / ASR，一键双击 `启动日语课堂.cmd` 全拉起。
   - **可选本机 NVIDIA GPU 零样本跨语种克隆**（`OpenMAIC/speech/clone_server.py`）：基于 **Qwen3-TTS-12Hz-0.6B-Base**（约 2.5 GB 显存），用 5–10 秒参考录音克隆同一声线讲中日双语，自动随 `启动日语课堂.cmd` 拉起。
   - 同时支持在课堂「音色配对台」一键切换 OpenMAIC 的云端/本地 TTS（MiniMax、Qwen-TTS 克隆、ElevenLabs、Azure Multilingual、OpenAI、VoxCPM2 等）。

---

## 目录结构

```text
AI_Teacher_JP_ZH/
├── AGENTS.md                  # AI 日语私教总协议（含工程/上课模式隔离）
├── profile.md                 # 学习者进度与各级别热力图（由 tools/srs.py 同步）
├── weak_points.md             # 活跃薄弱点表（由 tools/srs.py 同步）
├── agents/                    # 课前复习调度员 & 课后账本整理员 Subagent 规范
├── curriculum/                # JLPT N5–N1 261 单元分片 JSON 与精编课纲
├── data/jlpt_bundle/          # 清洗后的 JLPT 词/语法/汉字原始数据包
├── state/                     # 艾宾浩斯账本 ledger.json 与极简课后复盘
├── tools/                     # srs.py、test_srs.py、build_curriculum.py
└── OpenMAIC/                  # 定制版 OpenMAIC 网页端与本地语音服务（branch: jp-zh）
    ├── app/japanese/          # /japanese 日语互动课堂页面
    ├── components/japanese-classroom/  # 课堂交互、课程库、音色配对台
    ├── lib/japanese-classroom/         # 工作区 SRS 桥接、双语 TTS 预取管线
    ├── speech/                # 本地语音服务（Kokoro/MeloTTS/SenseVoice/HuBERT/Qwen3 克隆）
    └── 启动日语课堂.cmd       # Windows 一键启动脚本
```

---

## 快速启动（源码版 · Windows）

1. **安装前端依赖**（Node.js 22/24 + pnpm）：
   ```powershell
   cd OpenMAIC
   pnpm install
   ```
2. **初始化本机语音环境与基础模型**（SenseVoice + HuBERT + MeloTTS）：
   ```powershell
   python speech\manage.py setup
   ```
3. **（推荐）下载 Kokoro-82M 日/中神经语音权重** 到 `data/kokoro/`：
   - `kokoro-v1.0.int8.onnx` 与 `voices-v1.0.bin`（来自 `thewh1teagle/kokoro-onnx` `model-files-v1.0` Release）。
4. **启动课堂**：
   - 双击 `OpenMAIC/启动日语课堂.cmd`，自动打开 `http://127.0.0.1:3000/japanese`。
   - 右上角「模型设置」填入你自己的 LLM API Key 即可开启 AI 实时陪练；内置语音、跟读评测与 261 单元离线课均无需额外密钥。

> **免安装体验**：可直接从本仓库 **GitHub Releases** 下载打包好的 Windows x64 便携 ZIP，解压后双击 `启动日语课堂.cmd` 即用。

---

## 可选：本机 NVIDIA GPU 跨语种声音克隆（Qwen3-TTS-0.6B）

若电脑配备 NVIDIA 显卡（建议 6GB+ 显存），可在 `data/voice_clone/env` 安装 PyTorch CUDA 与 `qwen-tts`，将 `Qwen/Qwen3-TTS-12Hz-0.6B-Base` 下载到 `data/voice_clone/models/Qwen3-TTS-12Hz-0.6B-Base`，然后用内置脚本裁切 5–8 秒干净参考音频：

```powershell
python OpenMAIC\speech\trim_voice_ref.py your_audio.mp3 `
  --out-dir data\voice_ref `
  --id my_voice `
  --name "自定义克隆音色" `
  --ref-text "参考音频对应的精确文字" `
  --start 2.65 --end 8.25
```

重启 `启动日语课堂.cmd` 后，`manage.py` 会自动拉起本机克隆服务，并在课堂「音色配对台」顶部出现一键启用按钮。

---

## 许可与致谢

- 课堂框架基于 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) 二次开发。
- 本地语音与克隆组件致谢：Alibaba FunAudioLLM SenseVoice、Alibaba Qwen3-TTS（Apache-2.0）、hexgrad Kokoro-82M（Apache-2.0）、thewh1teagle kokoro-onnx（MIT）、MyShell.ai MeloTTS、sherpa-onnx、prj-beatrice / air-air Japanese HuBERT、OpenJTalk。
