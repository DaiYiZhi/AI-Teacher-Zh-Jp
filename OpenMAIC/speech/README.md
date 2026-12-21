# 本机英语与日语课堂

OpenMAIC 按原始大纲备课，在同一间课堂里提供中文讲解、日语示范、师生对话、随堂检验和回顾。SenseVoiceSmall 将中日语发言转成文字，MeloTTS 朗读中文，OpenJTalk 朗读日语。日语 HuBERT 将学生录音与示范读法按音素进行比较。语音服务在本机 CPU 上运行。

## 安装和启动

给同学分发时，使用 GitHub Releases 的 Windows x64 便携 ZIP。解压到可写目录后双击「启动英语课堂.cmd」或「启动日语课堂.cmd」，默认浏览器会打开所选课堂。便携包内含 Python、Node、预编译网页、本机语音模型、词典以及可编辑的 Markdown 和 Word 大纲示例。共享课堂和 Cloudflare Access 的配置见仓库首页，公开便携包默认只供本机使用。

源码目录下的同名启动器会优先调用项目虚拟环境。也可以在 OpenMAIC 目录使用 Python 3.11–3.13 运行以下命令。开发模式使用本机的 Node 和项目依赖。

```powershell
python speech/manage.py setup
python speech/manage.py start
```

在维护者的 Windows x64 机器上重新打包时，使用已准备好的 Python 3.13 语音环境、Node 开发依赖及 MSVC x64 可分发运行库。以下命令会重新构建网页，并把 ZIP 和 SHA-256 校验文件写到 OpenMAIC 上一级的 `release` 目录。

```powershell
.\data\japanese-speech\venv\Scripts\python.exe speech\package_windows.py
```

源码版首次安装将模型写入 `data/japanese-speech/models` 并校验 SHA-256。运行 `python speech/manage.py check` 可验证中日两种真实语音、转写和促音比对。固定版本及哈希见 `manage.py`、`mandarin-files.json`。[SenseVoice](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) · [日语音素模型](https://huggingface.co/air-air/japanese-hubert-base-phoneme-ctc-v4-ONNX) · [中文朗读模型](https://huggingface.co/csukuangfj/vits-melo-tts-zh_en)

## 上一节课

1. 打开[中日双语课堂](http://127.0.0.1:3000/japanese)，点「听老师讲」。两节示范课可直接离线学习，左侧可切换环节，随堂选择题和跟读反馈会随课程进度保存在浏览器中。
2. 在课堂右上角的「模型设置」连接教学模型。点击「课程大纲」，选择 Markdown 或 DOCX，预览提取的原文与表格。点「让 AI 读取大纲」，核对课次和原文引用，再选择本次课、点击备课。示例在压缩包的「课程大纲示例」中，页面里也能下载。
3. 参考大纲可以自由编排。文本支持 UTF-8 和带字节序标记的 UTF-16；Word 读取正文段落和表格。单次提交上限 60,000 字，较长大纲可在预览中保留本单元再发送。完整大纲送给选定模型，课堂对话还附上当前环节、讲义和近期师生发言。
4. 在「师生对话」中用中文或日语打字、说话。老师会回应具体问题，给出日语说法和中文解释。选择题可重做，随时可以继续上课。需要单句训练时可打开[独立发音练习](http://127.0.0.1:3000/pronunciation/new)。
完整 OpenMAIC Agent 工作台使用 `OPENMAIC_AGENT_RUNTIME_ENABLED=true` 和 PostgreSQL `DATABASE_URL`。便携版的双语课堂、按大纲备课和问答直接使用浏览器存储与所选教学模型。

启动器把网页绑定到 `127.0.0.1:3000`，语音接口绑定到 `127.0.0.1:18765`。语音服务提供 `GET /health`、兼容 OpenMAIC FunASR 的 `POST /v1/audio/transcriptions`、`POST /v1/reference` 和 `POST /v1/assess`。

Windows 下两门课共用「AI 语言课堂」控制窗口。关闭网页后，其他学员仍然可以使用服务。按 Q、关闭控制窗口或双击同目录的 `关闭课堂.cmd` 会停止网页、本机语音及启动器拉起的 GPU 语音。也可在该目录执行 `python speech/manage.py stop`。在其他系统上，按 Ctrl+C 结束课堂。
