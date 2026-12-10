# AI 日语教师课程大纲库（`curriculum/`）

本目录存放面向 **AI 日语教师 Agent** 读取与执行的标准化 Markdown 课程大纲。每份课纲均包含结构化元数据（YAML Frontmatter）、教学时长预算、阶段状态机、防发散与弹性约束、核心语音/对话素材，以及放行学生进入练习题的及格判定标准。

## 目录分类

```text
curriculum/
├── README.md                                      # 本说明文档与加载约定
├── shared/
│   └── teaching-protocol.md                       # 跨级别通用教学约束、弹性边界与放行判定协议
├── N5/
│   └── lesson-01-self-introduction.md             # JLPT N5 第 1 课：初次见面与自我介绍
└── N4/
    └── lesson-01-explaining-and-asking-help.md    # JLPT N4 第 1 课：说明情况与礼貌求助
```

## 命名与扩展规范

- **分级目录**：按 JLPT 级别建独立子目录（`N5/`、`N4/`，后续可扩展 `N3/`、`N2/`、`N1/` 或 `scenarios/`）。
- **课纲文件名**：`lesson-<两位序号>-<英文短语义>.md`（例如 `lesson-01-self-introduction.md`）。
- **单文件自包含**：每份单课大纲头部均声明 `protocol: ../shared/teaching-protocol.md`，同时在正文内完整保留本课的时长、约束、素材与放行标准，确保 Agent 即使只读取单课文件也能独立执行。

## Agent 读取建议

1. **System / Context 装配顺序**：先注入 `shared/teaching-protocol.md`（全局教学协议），再注入目标单课大纲（如 `N5/lesson-01-self-introduction.md`）。
2. **与 OpenMAIC 语音/课堂能力衔接**：
   - 跟读语句块严格使用 `日文正文 | 假名读音 | 简体中文释义` 格式，可直接用于 `OpenMAIC` 的 `generate_scene(type="pronunciation", targets=...)` 或 `/pronunciation/new`。
   - 本机语音评测引擎（OpenJTalk + 日语 HuBERT）评估的是**音素匹配度与完整度**，不评估东京式音高重音；Agent 给出口语反馈时必须严格遵守该边界。
   - 当本课结束前达到 `PASS` 或 `CONDITIONAL_PASS` 时，Agent 输出约定格式的 `<lesson_gate_decision>` 判定块，作为解锁/放行练习题的信号。
