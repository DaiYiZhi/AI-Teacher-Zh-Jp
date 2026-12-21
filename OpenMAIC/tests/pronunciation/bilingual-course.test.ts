import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/japanese-classroom/[action]/route';
import { demoLessons, demoPlan } from '@/lib/japanese-classroom/demo';
import { anchorsMatch, evaluateLessonGate, lesson } from '@/lib/japanese-classroom/lesson';
import { readOutlineFile } from '@/lib/japanese-classroom/outline-file';
import { studyState } from '@/lib/japanese-classroom/study';
import { resolveThinkingConfigForPreset } from '@/lib/japanese-classroom/thinking';
import {
  findMatchingExampleIndex,
  getShadowTarget,
  reconcileFocusCard,
} from '@/lib/japanese-classroom/stage-sync';
import {
  alignBilingualSegments,
  cleanForSpeech,
  getLocalHeavyConflict,
  localVoiceBackendGroup,
  matchingPartnerVoice,
  migrateRemovedLocalVoice,
  runParallelSpeechQueue,
  speechChunks,
} from '@/lib/japanese-classroom/voice';
import {
  loadWorkspaceCatalog,
  loadWorkspaceUnit,
} from '@/lib/japanese-classroom/workspace-bridge';

const { llm } = vi.hoisted(() => ({ llm: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM: llm }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async (_req: unknown, body: unknown) => ({
    model: {},
    thinkingConfig:
      body && typeof body === 'object' && 'thinkingConfig' in body
        ? (body as { thinkingConfig?: unknown }).thinkingConfig
        : undefined,
  }),
}));
const source = readFileSync('public/course-outlines/campus.md', 'utf8');
const post = (action: string, payload: unknown) =>
  POST(
    new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify(payload) }),
    { params: Promise.resolve({ action }) },
  );

beforeEach(() => {
  llm.mockReset();
});

describe('bilingual outline-based classes', () => {
  it('parses both guide parts locally and sends only the chosen tasks to lesson preparation', async () => {
    const outline = readFileSync('../curriculum/N4/lesson-01-explaining-and-asking-help.md', 'utf8');
    const result = await (await post('plan',{outline})).json();
    expect(result.result.lessons).toHaveLength(2);
    expect(llm).not.toHaveBeenCalled();
    llm.mockResolvedValueOnce({text:JSON.stringify(demoLessons[0])});
    const response=await post('lesson',{outline,course:result.result.title,selected:result.result.lessons[0]});
    expect(response.status).toBe(200);
    const {prompt,system}=llm.mock.calls[0][0];
    expect(system).toContain('禁止超纲');
    const lessonInput=JSON.parse(prompt);
    expect(lessonInput.outline).toContain('解释处境与铺垫求助');
    expect(lessonInput.outline).not.toContain('征求建议、请人帮忙与请求许可');
    expect(lessonInput.level).toBe('N4');
    expect(lessonInput.part).toBe(1);
  });

  it('keeps the current phase, guide restrictions and exact scored task, even on resumes with old outlines', async () => {
    const { instantLesson: material } = (await loadWorkspaceUnit('N4-01',1,'shared'))!;
    const { pacing } = studyState(material,{turns:[],scores:{'4/0':{value:85,hint:'',completeness:90}},answers:{}},4,{});
    const teacher = {ja:'はい。',zh:'好。',correction:''};
    llm.mockResolvedValueOnce({text:JSON.stringify(teacher)});
    const res = await post('turn',{
      outline:'旧版单元的前言'.repeat(600)+'下节课的独立测验答案',
      lesson:material,step:4,student:'刚完成第一句',eventType:'pronunciation_result',
      sessionContext:{pacing,isFirstClassToday:true},
      history:[{sectionTitle:'上个阶段',teacher,student:'无关的话题'}],
    });
    expect(res.status).toBe(200);
    const {system,prompt}=llm.mock.calls[0][0];
    const input=JSON.parse(prompt);
    expect(system).toContain('P5 听辨跟读');
    expect(input.outline).toContain('完整的敬语系统');
    expect(input.outline).toContain('拨音与促音');
    expect(input.currentTask.ja).toBe(material.sections[4].examples[1].ja);
    expect(input.nextTask).toBeUndefined();
    expect(input.sessionContext.pacing.next).toBeUndefined();
    expect(input.sessionContext.isFirstClassToday).toBe(false);
    expect(input.history).toEqual([]);
    expect(prompt).not.toContain('下节课的独立测验答案');
    expect(prompt).not.toContain('"accept"');
  });

  it('keeps editable Markdown in source order and accepts both built-in lessons', async () => {
    const raw = await readOutlineFile(
      new File(['\ufeff' + source.replace(/\r?\n/g, '\r\n')], '校园.MD'),
    );
    expect(raw).toBe(source.replace(/\r\n/g, '\n').trim());
    expect(anchorsMatch(raw, demoPlan)).toBe(true);
    for (const material of demoLessons) expect(lesson.safeParse(material).success).toBe(true);
  });

  it('reads the complete outline, retries malformed JSON once, and rejects an invented quotation', async () => {
    // First attempt emits broken JSON; retry recovers cleanly without failing as 502 UPSTREAM_ERROR.
    llm
      .mockResolvedValueOnce({ text: 'not valid json {{{' })
      .mockResolvedValueOnce({ text: JSON.stringify(demoPlan) });
    const recovered = await post('plan', { outline: source });
    expect(recovered.status).toBe(200);
    expect((await recovered.json()).result.lessons).toHaveLength(2);
    expect(llm).toHaveBeenCalledTimes(2);

    llm.mockResolvedValue({
      text: JSON.stringify({
        title: '错误课次',
        lessons: [{ title: '课', focus: '目标', anchor: '原文完全没有这个主题' }],
      }),
    });
    expect((await post('plan', { outline: source })).status).toBe(502);
  });

  it('prepares the selected lesson, accepts its quiz and rejects a mismatched slot', async () => {
    llm.mockResolvedValue({ text: JSON.stringify(demoLessons[1]) });
    const args = { outline: source, course: demoPlan.title, selected: demoPlan.lessons[1] };
    expect((await (await post('lesson', args)).json()).result.title).toBe(demoLessons[1].title);
    expect(JSON.parse(llm.mock.calls[0][0].prompt).selected.title).toBe(demoLessons[1].title);
    expect(
      (await post('lesson', { ...args, selected: { ...args.selected, anchor: '别的课程' } }))
        .status,
    ).toBe(400);
    const invalid = structuredClone(demoLessons[1]);
    invalid.sections[3].check!.correct = 99;
    expect(lesson.safeParse(invalid).success).toBe(false);
  });

  it('answers with both languages, gate signals, and receives the current board and exchange', async () => {
    const reply = {
      ja: '食堂でご飯を食べます。',
      zh: '这里的地点是动作发生的地方。',
      correction: '',
      studentIntent: 'question',
      masterySignal: 'passed',
      readyForNext: true,
      readyReason: '已经弄清了「に」和「で」的区别，可以进入随堂检验。',
      hint: '',
      srsSignals: [],
    };
    llm.mockResolvedValue({ text: JSON.stringify(reply) });
    const previous = { sectionTitle: '讲解', student: '在教室呢？', teacher: reply };
    const args = {
      outline: source,
      lesson: demoLessons[0],
      step: 3,
      history: [previous],
      student: '为什么用で？',
      choice: 'に',
    };
    expect((await (await post('turn', args)).json()).result).toEqual(reply);
    const given = JSON.parse(llm.mock.calls[0][0].prompt);
    expect(given.lesson.sections[given.step].title).toBe('把地点换成食堂');
    expect(given.history[0]).toEqual(previous);
    expect(given.choice).toBe('に');
    expect((await post('turn', { ...args, step: 10 })).status).toBe(400);
  });

  it('routes quoted and unquoted Japanese separately from Mandarin, strips symbols, and respects chunk limits', () => {
    const segments = speechChunks([
      { lang: 'zh', text: '地点后面用**「で」**。① → すみませんが（开场）再听一次。' },
      { lang: 'zh', text: '好'.repeat(370) },
    ]);
    expect(segments).toContainEqual({ lang: 'ja', text: 'で' });
    expect(segments).toContainEqual({ lang: 'ja', text: 'すみませんが' });
    expect(segments.every((s) => s.text.length <= 60 && !s.text.includes('**') && !s.text.includes('①'))).toBe(true);
  });

  it('splits long continuous paragraphs at sentence and clause boundaries with a fast-start first chunk', () => {
    const longParagraph =
      '记住两条铁律：第一，前面必须接普通形简体，绝不能把礼貌形直接塞进去，否则听起来非常别扭；第二，名词和形容动词后面一定要补上连接音，比如第一次来东京或者机器故障的场景，先说背景再礼貌求助会自然很多。';
    const chunks = speechChunks([{ lang: 'zh', text: longParagraph }]);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    // First chunk stays short so audio begins playing almost immediately
    expect(chunks[0].text.length).toBeLessThanOrEqual(28);
    expect(chunks.every((c) => c.text.length <= 52)).toBe(true);

    // Multilingual shared-voice mode preserves mixed ZH/JA lines while still splitting long sentences
    const mixed = speechChunks(
      [
        {
          lang: 'zh',
          text: '假设你第一次来东京车站迷路了，直接说「道が分かりません」略显生硬，今天我们升级成更自然的三步礼貌求助法，先听一遍完整示范。',
        },
      ],
      { preserveMixedLang: true, firstChunkMax: 30, maxChunk: 58 },
    );
    expect(mixed.length).toBeGreaterThanOrEqual(2);
    expect(mixed[0].text.length).toBeLessThanOrEqual(30);
    expect(mixed.every((c) => c.lang === 'zh' && c.text.length <= 58)).toBe(true);
  });

  it('matches Markdown headings cleanly against our N4 and N5 Lesson 1 outlines', () => {
    const n4Path = path.resolve(process.cwd(), '..', 'curriculum/N4/lesson-01-explaining-and-asking-help.md');
    const n4Raw = readFileSync(n4Path, 'utf8');
    expect(
      anchorsMatch(n4Raw, {
        title: 'N4 第 1 课',
        lessons: [
          {
            title: '说明情况与礼貌求助',
            focus: '～んです / ～たらいいですか / ～ていただけませんか',
            anchor: 'JLPT N4 第 1 课：说明情况与礼貌求助',
          },
        ],
      }),
    ).toBe(true);
  });

  it('evaluates 3-dimension lesson gate (HOLD -> CONDITIONAL_PASS -> PASS)', () => {
    const material = demoLessons[0];
    const hold = evaluateLessonGate({
      material,
      answers: {},
      scores: {},
      turns: [],
      remediationRounds: 0,
    });
    expect(hold.decision).toBe('HOLD');
    expect(hold.unlockExercises).toBe(false);

    const conditional = evaluateLessonGate({
      material,
      answers: { '3': 1 },
      scores: {},
      turns: [],
      remediationRounds: 2,
    });
    expect(conditional.decision).toBe('CONDITIONAL_PASS');
    expect(conditional.unlockExercises).toBe(true);

    const pass = evaluateLessonGate({
      material,
      answers: { '3': 1 },
      scores: {
        '3/0': { value: 90, hint: 'ok' },
        '2/0': { value: 85, hint: 'ok' },
      },
      turns: [
        {
          step: 1,
          sectionTitle: '讲解',
          student: 'にを使います',
          teacher: { ja: '正解！', zh: '对！', correction: '', masterySignal: 'passed', readyForNext: true },
        },
        {
          step: 3,
          sectionTitle: '练习',
          student: '食堂で食べます',
          teacher: { ja: '自然です！', zh: '很自然！', correction: '', masterySignal: 'passed', readyForNext: true },
        },
        {
          step: 4,
          sectionTitle: '小结',
          student: '家にいます。家で本を読みます。',
          teacher: { ja: '完璧です！', zh: '太棒了！', correction: '' },
        },
      ],
    });
    expect(pass.decision).toBe('PASS');
    expect(pass.recommendedTier).toBe('standard_and_extension');
  });

  it('loads workspace JLPT catalog and builds schema-valid instant lessons for N4-01, N5-01, and N3-01', async () => {
    const catalog = await loadWorkspaceCatalog();
    expect(catalog.available).toBe(true);
    if (!catalog.available) return;
    expect(catalog.currentUnit).toBe('N4-01');
    expect(catalog.units.length).toBeGreaterThanOrEqual(260);

    for (const unitId of ['N4-01', 'N5-01', 'N3-01']) {
      const loaded = await loadWorkspaceUnit(unitId);
      expect(loaded).not.toBeNull();
      const parsed = lesson.safeParse(loaded!.instantLesson);
      expect(parsed.success, `${unitId} instantLesson failed schema validation`).toBe(true);
    }
  });

  it('calms dramatic punctuation and emojis for TTS when calmTone is enabled', () => {
    expect(cleanForSpeech('太棒了！！记住～🎉（笑）真的吗！？', true)).toBe(
      '太棒了。记住 真的吗？',
    );
    expect(cleanForSpeech('太棒了！', false)).toBe('太棒了！');
  });

  it('keeps Japanese Kanji+kana with furigana intact and reads it once as JA (no 切ru or double kiru)', () => {
    const chunks = speechChunks([
      { lang: 'ja', text: 'トランプをよく切ってください。' },
      { lang: 'zh', text: '切る（きる）：【他动1】切，切开；断绝 · Please shuffle the cards carefully.' },
    ]);
    expect(chunks).toEqual([
      { lang: 'ja', text: 'トランプをよく切ってください。' },
      { lang: 'ja', text: 'きる' },
      { lang: 'zh', text: '切，切开；断绝' },
    ]);

    // Kanji-only Japanese headword + furigana reads ONCE as JA, while Chinese gloss + JA phrase preserves both
    const kanjiHead = speechChunks([
      { lang: 'zh', text: '切手（きって）：邮票' },
      { lang: 'zh', text: '初次见面与自我介绍（はじめまして）' },
    ]);
    expect(kanjiHead).toEqual([
      { lang: 'ja', text: 'きって' },
      { lang: 'zh', text: '邮票' },
      { lang: 'zh', text: '初次见面与自我介绍' },
      { lang: 'ja', text: 'はじめまして' },
    ]);

    // Unquoted delimiter-bounded Japanese verb stays JA as a whole word; Chinese grammar terms stay ZH
    const mixed = speechChunks([
      { lang: 'zh', text: '切る：切开。名词和な形容词，促音っ。' },
    ]);
    expect(mixed[0]).toEqual({ lang: 'ja', text: '切る' });
    expect(mixed.some((c) => c.lang === 'zh' && c.text.includes('名词和'))).toBe(true);
    expect(mixed.some((c) => c.lang === 'zh' && c.text.includes('促音'))).toBe(true);
  });

  it('accepts live voice-call turn events with dynamic focusCard and advanceStep', async () => {
    llm.mockResolvedValue({
      text: JSON.stringify({
        ja: 'トランプをよく切ってください。',
        zh: '先听我读一遍洗牌这句，然后你直接按住空格键跟我读。',
        correction: '',
        studentIntent: 'answer',
        masterySignal: 'progressing',
        readyForNext: false,
        advanceStep: false,
        speakOrder: 'zh_first',
        focusCard: {
          kind: 'shadow',
          title: '点名跟读',
          ja: 'トランプをよく切ってください。',
          kana: 'トランプをよくきってください。',
          zh: '请好好洗牌。',
          exampleIndex: 0,
        },
        srsSignals: [],
      }),
    });
    const res = await post('turn', {
      outline: source,
      lesson: demoLessons[0],
      step: 0,
      eventType: 'start_lesson',
      sessionContext: {
        today: '2026-12-11',
        timeOfDay: 'morning',
        isFirstClassToday: true,
        dailyWarmupDone: false,
        classesTodayCount: 0,
      },
      history: [],
      student: '学生刚刚点击开始一对一上课',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.focusCard.kind).toBe('shadow');
    expect(body.result.speakOrder).toBe('zh_first');

    // Verify N5-14 intro builds clean core vocab cards without scraped advanced corpus sentences
    const n514 = await loadWorkspaceUnit('N5-14');
    expect(n514).not.toBeNull();
    const intro = n514!.instantLesson.sections[0];
    expect(intro.kind).toBe('intro');
    expect(intro.examples.every((ex) => ex.speaker === '核心词')).toBe(true);
    expect(intro.examples.some((ex) => ex.ja.includes('トランプ') || ex.zh.includes('Please'))).toBe(false);
    expect(intro.examples.some((ex) => ex.zh.includes('【'))).toBe(false);
  });

  it('forwards thinkingConfig past Zod validation, tolerates null optional fields, and auto-downgrades rejected thinking params', async () => {
    // 1) Pure-Chinese warmup with null optional fields passes on attempt 1 (no wasted 2x LLM retry)
    llm.mockResolvedValueOnce({
      text: JSON.stringify({
        ja: '',
        zh: '上午好，今天过得怎么样？用中文随便聊一句就行。',
        correction: null,
        studentIntent: 'smalltalk',
        masterySignal: null,
        readyForNext: false,
        readyReason: null,
        hint: null,
        focusCard: {
          kind: 'warmup',
          title: '今日开场',
          word: null,
          ja: null,
          exampleIndex: null,
        },
        srsSignals: null,
      }),
    });
    const offCfg = resolveThinkingConfigForPreset('off', 'google', 'gemini-2.5-flash');
    expect(offCfg).toEqual({ mode: 'disabled', budgetTokens: 0 });

    const res = await post('turn', {
      outline: source,
      lesson: demoLessons[0],
      step: 0,
      history: [],
      student: '开始上课',
      thinkingConfig: offCfg,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(llm).toHaveBeenCalledTimes(1);
    // 4th arg to callLLM is thinkingConfig
    expect(llm.mock.calls[0][3]).toEqual(offCfg);
    expect(body.timing.attempts).toBe(1);
    expect(body.timing.thinkingMode).toBe('off');
    expect(body.result.ja).toBe('');
    expect(body.result.focusCard.kind).toBe('warmup');

    // 2) Forced-thinking model rejecting disabled thinking downgrades smoothly to low without failing
    llm.mockReset();
    llm
      .mockRejectedValueOnce(new Error('该模型始终思考,不支持关闭思考'))
      .mockResolvedValueOnce({
        text: JSON.stringify({
          ja: 'りんごを切ります。',
          zh: '把苹果切开。',
        }),
      });
    const downgraded = await post('turn', {
      outline: source,
      lesson: demoLessons[0],
      step: 0,
      history: [],
      student: '苹果怎么说？',
      thinkingConfig: { mode: 'disabled', enabled: false, effort: 'none' },
    });
    expect(downgraded.status).toBe(200);
    expect(llm).toHaveBeenCalledTimes(2);
    expect(llm.mock.calls[1][3]).toMatchObject({ mode: 'enabled', effort: 'low' });
  });

  it('synthesizes bilingual ZH/JA TTS chunks in parallel from t=0 while preserving strict playback order', async () => {
    const chunks = [
      { lang: 'zh' as const, text: '今天先学这个词' },
      { lang: 'ja' as const, text: 'あらう' },
      { lang: 'zh' as const, text: '意思是洗。' },
      { lang: 'ja' as const, text: 'てをあらいます' },
    ];
    let active = 0;
    let peakActive = 0;
    const played: string[] = [];
    // Chunk 1 (short JA word) finishes faster than chunk 0 (ZH), proving out-of-order synthesis
    // finishes concurrently while playback remains strictly ordered.
    const delays = [40, 10, 25, 15];
    const ctl = new AbortController();

    await runParallelSpeechQueue(
      chunks,
      async (chunk) => {
        const idx = chunks.indexOf(chunk);
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, delays[idx]));
        active -= 1;
        return new Blob([chunk.text]);
      },
      {
        initialParallel: 4,
        maxInflight: 4,
        playChunk: async (chunk) => {
          played.push(`${chunk.lang}:${chunk.text}`);
        },
      },
      ctl.signal,
    );

    expect(peakActive).toBe(4);
    expect(played).toEqual([
      'zh:今天先学这个词',
      'ja:あらう',
      'zh:意思是洗。',
      'ja:てをあらいます',
    ]);
  });

  it('supports SBV2, Fish S2-Pro Q6_K, Fish S1-mini, F5-TTS, and Kokoro slot resolution', () => {
    // Mismatched heavy GPU slots -> flagged in bilingual mode!
    expect(getLocalHeavyConflict('fish:zh_female', 'sbv2:jvnv_f1')).toMatchObject({
      zhSlot: 'fish',
      jaSlot: 'sbv2',
    });
    expect(getLocalHeavyConflict('s2pro:zh_female', 'fish:zh_female')).toMatchObject({
      zhSlot: 's2pro',
      jaSlot: 'fish',
    });

    // Same heavy slot -> zero swap!
    expect(getLocalHeavyConflict('fish:zh_female', 'fish:zh_female')).toBeNull();
    expect(getLocalHeavyConflict('s2pro:zh_female', 's2pro:zh_female')).toBeNull();

    // Lightweight F5-TTS (~750 MB) & Kokoro (~415 MB) coexist safely alongside SBV2 / Fish
    expect(getLocalHeavyConflict('f5:zh_female', 'sbv2:jvnv_f1')).toBeNull();
    expect(getLocalHeavyConflict('f5:zh_female', 'fish:zh_female')).toBeNull();
    expect(getLocalHeavyConflict('fish:zh_female', 'jf_alpha')).toBeNull();
    expect(getLocalHeavyConflict('zf_xiaoxiao', 'sbv2:jvnv_f1')).toBeNull();

    // Smart partner sync pairs SBV2 JA with F5-TTS ZH, and keeps Fish S1/S2 paired across ZH & JA
    expect(matchingPartnerVoice('sbv2:jvnv_f1', 'zh')).toBe('f5:zh_female');
    expect(matchingPartnerVoice('sbv2:jvnv_m1', 'zh')).toBe('f5:zh_male');
    expect(matchingPartnerVoice('s2pro:zh_female', 'ja')).toBe('s2pro:zh_female');
    expect(matchingPartnerVoice('fish:zh_female', 'ja')).toBe('fish:zh_female');
    expect(matchingPartnerVoice('f5:zh_female', 'ja')).toBeNull();

    // Removed local GPU models migrate seamlessly to Fish S1-mini equivalents
    expect(migrateRemovedLocalVoice('qwen17b:Serena')).toBe('fish:zh_female');
    expect(migrateRemovedLocalVoice('qwen17b:Uncle_Fu')).toBe('fish:zh_male');
    expect(migrateRemovedLocalVoice('cosy3:zh_male')).toBe('fish:zh_male');
    expect(migrateRemovedLocalVoice('clone:friend_zh')).toBe('fish:friend_zh');

    // PyTorch / CUDA GPU engines share the gpu-torch serialization group while Kokoro runs independently
    expect(localVoiceBackendGroup('sbv2:jvnv_f1')).toBe('gpu-torch');
    expect(localVoiceBackendGroup('s2pro:zh_female')).toBe('gpu-torch');
    expect(localVoiceBackendGroup('f5:zh_female')).toBe('gpu-torch');
    expect(localVoiceBackendGroup('fish:zh_female')).toBe('gpu-torch');
    expect(localVoiceBackendGroup('jf_alpha')).toBe('kokoro');
  });

  it('supports full-Japanese immersion mode with aligned segments and synchronized chunk callbacks', async () => {
    // 1. Sentence alignment prefers explicit segments and falls back cleanly to sentence splitting
    expect(
      alignBilingualSegments('こんにちは。今日はどうですか。', '你好。今天怎么样？', [
        { ja: 'こんにちは。', zh: '你好。' },
        { ja: '今日はどうですか。', zh: '今天怎么样？' },
      ]),
    ).toEqual([
      { ja: 'こんにちは。', zh: '你好。' },
      { ja: '今日はどうですか。', zh: '今天怎么样？' },
    ]);

    expect(alignBilingualSegments('こんにちは。今日はどうですか。', '你好。今天怎么样？')).toEqual([
      { ja: 'こんにちは。', zh: '你好。' },
      { ja: '今日はどうですか。', zh: '今天怎么样？' },
    ]);

    // 2. speechChunks preserves segmentIndex and runParallelSpeechQueue emits onChunkStart in playback order
    const taggedChunks = speechChunks([
      { lang: 'ja', text: 'こんにちは。', segmentIndex: 0 },
      { lang: 'ja', text: '今日は新しい言葉を練習しましょう。', segmentIndex: 1 },
    ]);
    expect(taggedChunks.map((c) => c.segmentIndex)).toEqual([0, 1]);

    const startedSegs: number[] = [];
    const ctl = new AbortController();
    await runParallelSpeechQueue(
      taggedChunks,
      async (chunk) => new Blob([chunk.text]),
      {
        initialParallel: 2,
        maxInflight: 2,
        onChunkStart: (_idx, chunk) => startedSegs.push(chunk.segmentIndex ?? -1),
        playChunk: async () => {},
      },
      ctl.signal,
    );
    expect(startedSegs).toEqual([0, 1]);

    // 3. /api/japanese-classroom/turn injects ja_only instructions and validates segments cleanly
    llm.mockReset();
    llm.mockResolvedValueOnce({
      text: JSON.stringify({
        ja: 'こんにちは。今日はいい天気ですね。',
        zh: '你好。今天天气真不错。',
        segments: [
          { ja: 'こんにちは。', zh: '你好。' },
          { ja: '今日はいい天気ですね。', zh: '今天天气真不错。' },
        ],
        speakOrder: 'ja_first',
      }),
    });
    const res = await post('turn', {
      outline: source,
      lesson: demoLessons[0],
      step: 0,
      history: [],
      student: '开始上课',
      teachingMode: 'ja_only',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(llm).toHaveBeenCalledTimes(1);
    expect(llm.mock.calls[0][0].system).toContain('全日语沉浸授课模式');
    expect(llm.mock.calls[0][0].system).toContain('直接说出口的纯文本');
    expect(llm.mock.calls[0][0].system).toContain('引号里面不要加句号或省略号');
    expect(body.result.segments).toEqual([
      { ja: 'こんにちは。', zh: '你好。' },
      { ja: '今日はいい天気ですね。', zh: '今天天气真不错。' },
    ]);
  });

  it('reconciles focusCard with teacher speech so top utterance and bottom shadow target never diverge', () => {
    const sampleSection = {
      kind: 'practice' as const,
      title: '点名跟读',
      teacher: { ja: '練習しましょう。', zh: '来练习。' },
      question: { ja: 'どれが正しいですか。', zh: '哪项正确？' },
      examples: [
        { speaker: '核心词', ja: '初めて', kana: 'はじめて', zh: '第一次' },
        { speaker: '核心词', ja: '切符', kana: 'きっぷ', zh: '车票' },
      ],
      check: null,
    };

    // 1. Stale exampleIndex: 0 from LLM must NOT graft example[0]'s kana/zh onto a different word
    //    and must NOT match index 0 for scoring!
    const customVocab = reconcileFocusCard({
      card: { kind: 'vocab', word: 'コーヒー', zh: '咖啡', exampleIndex: 0 },
      section: sampleSection,
      replyJa: '「コーヒー」と言ってみましょう。',
      replyZh: '试着说一下「コーヒー」。',
    });
    expect(customVocab.word).toBe('コーヒー');
    expect(customVocab.ja).toBe('コーヒー');
    expect(customVocab.kana).toBeUndefined(); // MUST NOT inherit 'はじめて'!
    expect(customVocab.exampleIndex).toBeUndefined();
    expect(findMatchingExampleIndex(customVocab, sampleSection)).toBe(-1);
    expect(getShadowTarget(customVocab, sampleSection)).toBe('コーヒー');

    // 2. Vocab card with collocation: when teacher asks to read the headword, shadow target is the headword (NOT collocation!)
    const headwordVocab = reconcileFocusCard({
      card: {
        kind: 'vocab',
        word: '言う',
        kana: 'いう',
        zh: '说',
        collocationJa: '本当のことを言う',
        collocationKana: 'ほんとうのことをいう',
        collocationZh: '说真话',
      },
      section: sampleSection,
      replyJa: 'まず「言う」を読んでみましょう。',
      replyZh: '先试着读一下「言う」。',
    });
    expect(headwordVocab.kind).toBe('vocab');
    expect(getShadowTarget(headwordVocab, sampleSection)).toBe('言う');

    // 3. When teacher explicitly asks to shadow the collocation phrase, promote directly to shadow card targeting that exact phrase!
    const collShadow = reconcileFocusCard({
      card: {
        kind: 'vocab',
        word: '切る',
        collocationJa: 'りんごを切ります',
        collocationKana: 'りんごをきります',
        collocationZh: '切苹果',
      },
      section: sampleSection,
      replyJa: '次は「りんごを切ります」と言ってみてください。',
      replyZh: '接下来请读一下「りんごを切ります」。',
    });
    expect(collShadow.kind).toBe('shadow');
    expect(getShadowTarget(collShadow, sampleSection)).toBe('りんごを切ります');

    // 4. Stale shadow card (example[0] "初めて") disagrees with what teacher actually asked to repeat ("切符")
    const alignedShadow = reconcileFocusCard({
      card: { kind: 'shadow', ja: '初めて', exampleIndex: 0 },
      section: sampleSection,
      replyJa: '次は「切符」を声に出して読んでみましょう。',
      replyZh: '接下来请大声读「切符」。',
    });
    expect(alignedShadow.ja).toBe('切符');
    expect(alignedShadow.kana).toBe('きっぷ');
    expect(alignedShadow.exampleIndex).toBe(1);
    expect(findMatchingExampleIndex(alignedShadow, sampleSection)).toBe(1);
  });
});
