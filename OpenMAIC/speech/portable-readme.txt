AI 日语课堂 · Windows x64 便携版

1. 在 Windows 10/11 的 64 位 Intel 或 AMD 电脑上，先把整个 ZIP 解压到可写文件夹。双击里面的「启动日语课堂.cmd」。第一次启动可能需要等一会儿。
2. 默认浏览器会打开 http://127.0.0.1:3000/japanese 。保留启动窗口，下课后按 Ctrl+C。
3. 可直接进入「JLPT N5–N1 260 单元系统课库」（默认起点 N4-01，附 N5 查漏池与完整 260 个主题分片单元），也可上「校园里的日语」。点「听老师讲」听老师用中文 MeloTTS 与日语 Kokoro-82M 神经语音双语讲解，在课堂中跟读任意例句（本机 CPU 实时音素对比）、与老师互动对话并通过及格放行判定，课末一键同步到艾宾浩斯复习账本（state/ledger.json）。
4. 要按自己的大纲备课或自由对话，先点右上角「模型设置」连接自己的教学模型。点「课程大纲」，可切换「JLPT 260 单元课库」或「导入外部大纲」（拖入 .md 或 .docx）。压缩包的「课程大纲示例」文件夹里有可直接参考和编辑的模板（含 N5/N4 第 1 课精编课纲）。
5. 上课时，在「师生对话」打字发送，或点「说话」录音转文字后编辑发送。可用中文、日语提问或回答。内置本地语音服务同时兼容 OpenMAIC 的 Lemonade TTS / ASR 与 FunASR，无需另行安装或启动 Lemonade Server。

Python、Node、日中口语转写（SenseVoice）、日语音素模型（HuBERT）、日语神经语音（Kokoro-82M，含 jf_alpha / jf_gongitsune / jf_nezumi / jf_tebukuro / jm_kumo 5 种声线）、中文朗读（MeloTTS）以及 JLPT N5–N1 260 单元课库与艾宾浩斯脚本均已随包提供。跟读时在本机 CPU 上比较音素，匹配度是练习参考。使用云端教学模型时，该服务会收到导入的大纲文字、备课和答疑所需的课堂内容及发言。语音服务使用本机端口 18765，网页使用端口 3000。

个人设置和课堂保存在当前浏览器；课堂汇总与艾宾浩斯进度保存在本目录的 web/data 与 state/。分享时请发送原始 ZIP，这样同学拿到的是空白课堂。授课或跟读页面只能在启动服务的那台电脑上通过上述地址打开。

第三方来源与许可

OpenMAIC 由 THU-MAIC 发布。SenseVoiceSmall 来自 Alibaba / FunAudioLLM，INT8 版本由 sherpa-onnx 项目提供。日语 HuBERT 音素模型来自 prj-beatrice，ONNX 版本由 air-air 提供。日语神经语音 Kokoro-82M 来自 hexgrad（Apache-2.0），通过 kokoro-onnx（thewh1teagle）与 misaki/unidic-lite 推理；OpenJTalk 音素提取来自 MMDAgent Project Team / Nagoya Institute of Technology。中文朗读使用 MyShell.ai 的 MeloTTS，由 sherpa-onnx 项目转换。许可与致谢见 licenses、runtime、data/japanese-speech/models 及各依赖自带的许可文件。
