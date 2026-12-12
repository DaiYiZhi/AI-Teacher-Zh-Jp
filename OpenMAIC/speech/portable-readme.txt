AI 日语课堂 · Windows x64 便携版

1. 在 Windows 10/11 的 64 位 Intel 或 AMD 电脑上，先把整个 ZIP 解压到可写文件夹。双击里面的「启动日语课堂.cmd」。第一次启动可能需要等一会儿。
2. 默认浏览器会打开 http://127.0.0.1:3000/japanese 。保留启动窗口，下课后按 Ctrl+C。
3. 点「选课 / SRS」进入 JLPT 体系课库。主线从 N4-01 第 1 课开始，N5 可用于查漏补缺。也可以从「校园里的日语」开始。每课目标 60 分钟，单元通常分两课，内容多时增加课次。
4. 点「开始一对一上课」，按住空格说话、松开发送，也可点击麦克风或打字。进入「练习」和「测验」逐题作答。N5、N4 有汉字注音和分词，N5 另有罗马音。可在课堂顶部单独开关。读音题提交后才显示注音。
5. 内置讲义、客观题和本机跟读可离线使用。自由对话、教师判断独立表达和 AI 备课需要在「模型设置」里连接自己的教学模型。可从「选课 / SRS」导入 .md 或 .docx，示例见「课程大纲示例」。
6. 下课时点「下课复盘」。通过后点归档按钮可同步到复习账本。未完成的课可在同一浏览器续学。升级时请解压到新目录，保留旧版与学习记录备份。

Python、Node、日中口语转写（SenseVoice）、日语音素模型（HuBERT）、日语神经语音（Kokoro-82M，含 jf_alpha / jf_gongitsune / jf_nezumi / jf_tebukuro / jm_kumo 5 种声线）、中文朗读（MeloTTS）以及 JLPT N5–N1 260 单元课库与艾宾浩斯脚本均已随包提供。跟读时在本机 CPU 上比较音素，匹配度是练习参考。使用云端教学模型时，该服务会收到导入的大纲文字、备课和答疑所需的课堂内容及发言。语音服务使用本机端口 18765，网页使用端口 3000。

个人设置和课堂保存在当前浏览器，课堂汇总与艾宾浩斯进度保存在本目录的 web/data 与 state/。分享时请发送原始 ZIP，这样同学拿到的是空白课堂。授课或跟读页面只能在启动服务的那台电脑上通过上述地址打开。

第三方来源与许可

OpenMAIC 由 THU-MAIC 发布。SenseVoiceSmall 来自 Alibaba / FunAudioLLM，INT8 版本由 sherpa-onnx 项目提供。日语 HuBERT 音素模型来自 prj-beatrice，ONNX 版本由 air-air 提供。日语神经语音 Kokoro-82M 来自 hexgrad（Apache-2.0），通过 kokoro-onnx（thewh1teagle）与 misaki/unidic-lite 推理；OpenJTalk 音素提取来自 MMDAgent Project Team / Nagoya Institute of Technology。中文朗读使用 MyShell.ai 的 MeloTTS，由 sherpa-onnx 项目转换。许可与致谢见 licenses、runtime、data/japanese-speech/models 及各依赖自带的许可文件。
