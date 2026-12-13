AI 语言课堂 · Windows x64 便携版

开始使用

1. 在 Windows 10 或 11 的 64 位 Intel 或 AMD 电脑上，将整个 ZIP 解压到可写的新目录。不要在压缩包里直接运行。升级前请保留旧目录和学习记录备份。
2. 打开「语言课堂」文件夹，双击「启动英语课堂.cmd」或「启动日语课堂.cmd」。第一次启动可能需要一会儿，请保留启动窗口。两门课共用一套本机服务，在网页顶部可以切换。
3. 如果浏览器没有自动打开，访问 http://127.0.0.1:3000/english 或 http://127.0.0.1:3000/japanese 。网页使用端口 3000，本机语音服务使用端口 18765。结束学习后在启动窗口按 Ctrl+C。

英语

打开「查看考纲」选择级别和单元。英语从 Pre-A1 到 C2，B1 起逐步加入雅思训练。每条路线有 1,200 个课次。每课以约 90 分钟为目标，可以分次完成。单词本支持听词、听例句、收藏和拼写练习。
进入「习题与试卷」可生成练习、交卷核对和下载学生卷、解析 PDF。听力试卷会先准备整卷录音，再连续播放，也可以下载听力 WAV。

日语

「选课 / SRS」提供 JLPT N5 至 N1 共 260 个主题单元。主线从 N4-01 第 1 课开始，N5 可用于查漏补缺。每课目标 60 分钟。可在「课程大纲示例」里找到可导入的 Markdown 和 Word 大纲。
点「开始一对一上课」后，按住空格说话、松开发送，也可点击麦克风或打字。进入「下课复盘」后按页面提示归档。「大课习题」支持按单元与进度生成练习和 A4 打印卷。

语音、模型和数据

便携版内置 Python、Node.js、预编译网页、课库、复习脚本和 CPU 语音模型。可离线使用预置讲义、客观题、本地带练和本机语音。日语跟读匹配度只作练习参考。
AI 备课、开放题反馈、对话和云端朗读需自行连接相应服务。英语和日语各自保存模型与 TTS 设置。使用外部服务时，相关文本和发言会发给所选服务商，可能产生费用。包内没有预置个人 API Key、学员记录或可选 GPU 克隆模型。
个人设置与部分进度保存在当前浏览器。课堂汇总和日语复习账本位于本目录的 web/data 与 state 文件夹。请勿转发使用过的目录。分享软件请发送原始 ZIP。
此包供本机学习。需要托管多人课堂时，请按仓库 README 的源码部署说明配置 Cloudflare Tunnel 与 Access。请勿公开管理后台或语音端口。

第三方来源与许可

OpenMAIC 由 THU-MAIC 发布。SenseVoiceSmall 来自 Alibaba / FunAudioLLM，INT8 版本由 sherpa-onnx 项目提供。日语 HuBERT 音素模型来自 prj-beatrice，ONNX 版本由 air-air 提供。日语神经语音 Kokoro-82M 来自 hexgrad（Apache-2.0），通过 kokoro-onnx（thewh1teagle）与 misaki/unidic-lite 推理。OpenJTalk 音素提取来自 MMDAgent Project Team / Nagoya Institute of Technology。中文朗读使用 MyShell.ai 的 MeloTTS，由 sherpa-onnx 项目转换。许可与致谢见 licenses、runtime、data/japanese-speech/models 及各依赖自带的许可文件。
