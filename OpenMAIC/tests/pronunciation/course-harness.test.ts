import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/japanese-classroom/[action]/route';
import { partCount, splitUnit } from '@/lib/japanese-classroom/hour-lesson';
import { buildLectureCourse, buildLectureSlides } from '@/lib/japanese-classroom/lecture-course';
import { period, question } from '@/lib/japanese-classroom/lecture-practice';
import { lesson as lessonSchema } from '@/lib/japanese-classroom/lesson';
import { loadWorkspaceUnit } from '@/lib/japanese-classroom/workspace-bridge';
import {
  auditCatalogPartitions,
  auditJapaneseMcqHeuristics,
  auditLexicalCompliance,
  buildUnitPartitionPlan,
  classifyGrammarRegister,
  compileArtifactToLectureCourse,
  compileArtifactToTutorLesson,
  extractTargetBlank,
  harnessDirFor,
  matchesVocabLemma,
  regulateCorePacingBudget,
  runJapaneseLessonHarness,
  selectCourseArchetype,
  simulateLessonPacing,
  type HarnessModelCaller,
} from '@/lib/japanese-classroom/harness';
import { emptyLog, practiceStats, type PracticeLog } from '@/lib/japanese-classroom/lecture-progress';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
} from '@/lib/japanese-classroom/workspace-bridge';

const { callLLM } = vi.hoisted(() => ({ callLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));

const root = resolve('..');
const readUnit = (rel: string) =>
  JSON.parse(readFileSync(join(root, 'curriculum', rel + '.json'), 'utf8')) as WorkspaceUnitFile;
const indexJson = JSON.parse(readFileSync(join(root, 'curriculum', 'index.json'), 'utf8')) as {
  units: WorkspaceUnitSummary[];
};
const catalog = indexJson.units.filter((u) => u.order > 0);

function buildMockCaller(opts?: {
  injectN1Once?: boolean;
  injectAmbiguousFirstGap?: boolean;
  recordCalls?: { stageName: string; input: Record<string, unknown> }[];
}) {
  let n1Injected = false;
  let ambiguousInjected = false;
  let repairedMcqOnce = false;
  let stageCalls = 0;

  const caller: HarnessModelCaller = async ({ stageName, input }) => {
    stageCalls++;
    opts?.recordCalls?.push({ stageName, input });
    if (stageName === 'blueprint') {
      const partition = input.partition as ReturnType<typeof buildUnitPartitionPlan>;
      return {
        goalZh: '课末能在不看提示的情况下，说明刚完成的事和物品材质并回应追问。',
        openingJa: '今日はできたばかりのことを話しましょう。',
        openingZh: '今天来聊聊刚刚完成的事情。',
        closeJa: '使った言葉と形を覚えておきましょう。',
        closeZh: '记住今天用过的词和句型。',
        coreVocabIds: partition.coreVocab.map((v) => v.id),
        outOfScopeZh: ['不展开书面敬语体系。'],
        storyWorld: {
          settingZh: '林和佐藤在学校教室整理报告与桌椅。',
          roleA: '林',
          roleB: '佐藤',
          initialGoalZh: '林刚写完报告，想确认提交地点。',
          complicationZh: '林不小心把报告放在别的教室了，且老师很快要出门。',
          resolutionZh: '两人先看清材质特征找回报告，再马上送到办公室。',
          transferSettingZh: '在图书馆借书归还时向管理员解释刚刚弄丢了卡片。',
          allowedStoryNounsJa: ['図書館', 'オフィス'],
        },
        encounterPlan: partition.grammarTargets.map((g) => ({
          itemId: g.id,
          itemKind: 'grammar',
          label: g.title,
          noticingFocusZh: '在故事里感知接续差异',
          controlledFocusZh: '精确标出接续位置',
          interleavedTrapZh: '避免直译漏掉关键助词',
          transferTaskZh: '在图书馆新场景独立使用',
        })),
      };
    }

    if (stageName === 'discourse') {
      const partition = input.partition as ReturnType<typeof buildUnitPartitionPlan>;
      return {
        title: '教室のレポート',
        sceneZh: '林和佐藤准备交报告时发现拿错了文件袋。',
        complicationTurnIndex: 3,
        lines: [
          { speaker: '林', role: 'A', ja: 'レポートを書いたばかりです。', kana: 'れぽーとをかいたばかりです。', zh: '我刚写完报告。', grammarNote: 'た形接ばかり表示刚刚完成。', patternBadge: '〜ばかり' },
          { speaker: '佐藤', role: 'B', ja: 'よかったですね。すぐ行きましょう。', kana: 'よかったですね。すぐいきましょう。', zh: '太好了，马上去交吧。', grammarNote: '催促一起行动。' },
          { speaker: '林', role: 'A', ja: 'あ、大切な紙を忘れてしまいました。', kana: 'あ、たいせつなかみをわすれてしまいました。', zh: '啊，我不小心把重要纸张忘了。', grammarNote: 'てしまう表示遗憾与失误。', patternBadge: 'てしまう' },
          { speaker: '佐藤', role: 'B', ja: 'どの机ですか。木でできていますか。', kana: 'どのつくえですか。きでできていますか。', zh: '是哪张桌子？是木头做的吗？', grammarNote: '材料接でできている。', patternBadge: 'でできている' },
          { speaker: '林', role: 'A', ja: 'はい、窓の近くの机です。', kana: 'はい、まどのちかくのつくえです。', zh: '是的，靠近窗户的那张桌子。', grammarNote: '位置名词用近く。' },
          { speaker: '佐藤', role: 'B', ja: 'じゃあ、今から一緒に取りに行きましょう。', kana: 'じゃあ、いまからいっしょにとりにいきましょう。', zh: '那我们现在一起去拿吧。', grammarNote: '目的移动句。' },
        ],
        grammarGuides: partition.grammarTargets.map((g, i) => ({
          id: g.id,
          teacherTipZh: `注意「${g.title}」的接续和语境限制。`,
          teacherTipJa: `「${g.title.replace(/[〜～/]/gu, '')}」の形に気をつけてください。`,
          teacherTipTranslationZh: `请注意「${g.title}」的接续形式。`,
          examples: [
            { ja: `これは紙と木でできていますよ。`, zh: '这是纸和木头做的。' },
            { ja: `今朝ここに来たばかりです。`, zh: '今天早上刚来这里。' },
          ].slice(i % 2, (i % 2) + 1).concat([
            { ja: `水を全部飲んでしまいました。`, zh: '不小心把水全喝完了。' },
          ]),
          comparisons: g.title.includes('ばかり')
            ? [
                {
                  left: { ja: '今朝、日本に来たばかりです。', zh: '主观觉得刚来。', focus: '来たばかり' },
                  right: { ja: '今朝、日本に来ました。', zh: '客观陈述来过。', focus: '来ました' },
                  differenceZh: 'ばかり强调主观觉得刚刚发生。',
                  differenceJa: 'ばかりは直後だという気持ちを表します。',
                },
                {
                  left: { ja: 'ご飯を食べたばかりです。', zh: '刚吃完饭。', focus: '食べたばかり' },
                  right: { ja: 'ご飯を食べています。', zh: '正在吃饭。', focus: '食べています' },
                  differenceZh: '一个表刚结束，一个表正在进行。',
                  differenceJa: '終わった直後と今の動作の違いです。',
                },
              ]
            : g.title.includes('しまう')
              ? [
                  {
                    left: { ja: '本を全部読んでしまいました。', zh: '彻底读完。', focus: '読んでしまいました' },
                    right: { ja: '本を全部読みました。', zh: '普通陈述读完。', focus: '読みました' },
                    differenceZh: 'てしまう带彻底完成语气。',
                    differenceJa: 'てしまうは最後まで終えた気持ちです。',
                  },
                  {
                    left: { ja: '鍵を忘れてしまいました。', zh: '糟糕忘带钥匙。', focus: '忘れてしまいました' },
                    right: { ja: '鍵を忘れました。', zh: '客观说忘了。', focus: '忘れました' },
                    differenceZh: '失误时常用てしまう表达遗憾。',
                    differenceJa: '失敗した時はてしまうがよく使われます。',
                  },
                ]
              : [
                  {
                    left: { ja: 'この机は木でできています。', zh: '看出原材料。', focus: '木でできています' },
                    right: { ja: 'この酒は米からできています。', zh: '看不出原材料。', focus: '米からできています' },
                    differenceZh: '看得出材质用で，发生质变用から。',
                    differenceJa: '材料が分かる時はでを使います。',
                  },
                  {
                    left: { ja: 'この家は紙でできています。', zh: '材质构成。', focus: 'でできています' },
                    right: { ja: 'この家は紙です。', zh: '不够自然。', focus: 'です' },
                    differenceZh: '表达制成要用でできている。',
                    differenceJa: '材料から作る時はでできていると言います。',
                  },
                ],
        })),
        vocabCollocations: partition.coreVocab.map((v) => ({
          id: v.id,
          ja: `${v.word}を 使う`,
          kana: `${v.reading}を つかう`,
          zh: `使用${v.meaningZh}`,
        })),
      };
    }

    if (stageName === 'discourse-refine') {
      return { items: [] };
    }

    if (stageName === 'gate-c-audit') {
      const qs = input.questions as { n: number; options: { choice: string }[] }[];
      return {
        items: qs.map((q) => {
          const isAmbiguousFirst =
            Boolean(opts?.injectAmbiguousFirstGap) && !ambiguousInjected && !repairedMcqOnce;
          if (isAmbiguousFirst) {
            ambiguousInjected = true;
            repairedMcqOnce = true;
          }
          return {
            n: q.n,
            fair: !isAmbiguousFirst,
            repair: isAmbiguousFirst ? '语境线索不足导致两个选项都能成立，请补足限定条件。' : undefined,
            options: q.options.map((o) => {
              const isCorrect =
                o.choice === 'でできている' ||
                o.choice === 'てしまいました' ||
                o.choice === 'ばかり';
              const wrongZhMap: Record<string, string> = {
                にできている: '表示材质原料时不用格助词に，应使用で。',
                をできている: 'を标记宾语动作对象，不能表达物品材质。',
                ておきました: 'ておく表示提前准备，不表达遗憾或彻底失误。',
                てみました: 'てみる表示尝试做某事，与本句遗憾语气不符。',
                ところ: 'ところ偏重动作阶段节点，不表达刚发生的主观感受。',
                あと: 'あと表示客观先后顺序，接续与语气均不同于ばかり。',
              };
              const wrongJaMap: Record<string, string> = {
                にできている: '材料には「に」ではなく「で」を使います。',
                をできている: '「を」は対象なので材料には合いません。',
                ておきました: '準備の意味なので後悔の場面に合いません。',
                てみました: '試す意味になり、失敗の気持ちになりません。',
                ところ: '動作の段階を指し、直後の気持ちとは違います。',
                あと: '時間の順序だけを表し、主観的な直後感がありません。',
              };
              return {
                choice: o.choice,
                plausible: true,
                fits: isAmbiguousFirst ? true : isCorrect,
                zh: isCorrect
                  ? '此处接续与说话意图完全吻合，能自然承接语境。'
                  : wrongZhMap[o.choice] || `换成「${o.choice}」会改变句意或造成接续错误。`,
                ja: isCorrect
                  ? 'この場面の接続と気持ちに合います。'
                  : wrongJaMap[o.choice] || `「${o.choice}」に変えると意味が変わります。`,
              };
            }),
          };
        }),
      };
    }

    // Activities drafting & surgical repair passes
    const slots = input.slots as {
      n: number;
      kind: string;
      target: string;
      meaning?: string;
      reason?: string;
    }[];
    const isRepair = stageName.startsWith('repair-');

    return {
      items: slots.map((slot) => {
        const { n, kind, target } = slot;
        const why = `第${n}题考查目标用法与语境匹配。`;
        const whyJa = `${n}番は場面に合う形を選びます。`;

        if (kind === 'listen') {
          return {
            n,
            evidenceLines: [1, 3],
            quote: '忘れてしまいました',
            zh: `第${n}问：结合前半段，林刚写完报告后遇到了什么意外？`,
            key: '把重要纸张忘在了别处',
            wrong: ['决定不去交报告', '把桌子弄坏了'],
            why,
            whyJa,
          };
        }
        if (kind === 'role') {
          return {
            n,
            zh: `第${n}轮回应对方提问。`,
            partnerJa: `${n}番の教室ですか。`,
            partnerZh: `是第${n}号教室吗？`,
            ja: `${n}番の教室で待っています。`,
            why,
            whyJa,
          };
        }
        if (kind === 'word') {
          if (opts?.injectN1Once && !n1Injected && !isRepair) {
            n1Injected = true;
            return {
              n,
              markedJa: `この[${target}]の使用を禁じる。`,
              say: 'よく使うものです。',
              zh: '是经常使用的东西。',
              why,
              whyJa,
            };
          }
          return {
            n,
            markedJa: `毎日${n}回[${target}]を使います。`,
            say: '毎日必要なものです。',
            zh: '是每天需要的东西。',
            why,
            whyJa,
          };
        }
        if (kind === 'open') {
          return {
            n,
            zh: `第${n}项：请用日语描述你的情况。`,
            ja: target.includes('しまう')
              ? `${n}番目の紙をなくしてしまいました。`
              : target.includes('ばかり')
                ? `${n}番のバスに乗ったばかりです。`
                : `この${n}番の机は木でできています。`,
            why,
            whyJa,
          };
        }
        // gap / repair MCQ — test bracketed repeated particle for `でできている`!
        const key = target.includes('しまう')
          ? 'てしまいました'
          : target.includes('ばかり')
            ? 'ばかり'
            : 'でできている';
        const markedJa =
          key === 'でできている'
            ? `部屋で${n}番の椅子を木[でできている]か見ます。`
            : key === 'てしまいました'
              ? `${n}番の電車に乗り遅れ[てしまいました]。`
              : `${n}番の部屋に着いた[ばかり]です。`;
        return {
          n,
          markedJa,
          zh: `第${n}题：${isRepair ? '明确是刚到五分钟内，' : ''}选出符合语境的表达。`,
          key,
          wrong:
            key === 'でできている'
              ? ['にできている', 'をできている']
              : key === 'てしまいました'
                ? ['ておきました', 'てみました']
                : ['ところ', 'あと'],
          why,
          whyJa,
        };
      }),
    };
  };

  return { caller, getStageCalls: () => stageCalls };
}

describe('Japanese AI Course Generation & Verification Harness', () => {
  let tempDir = '';

  beforeEach(async () => {
    callLLM.mockReset();
    tempDir = await mkdtemp(join(tmpdir(), 'jp-harness-test-'));
    vi.stubEnv('JP_CURRICULUM_ROOT', root);
    vi.spyOn(process, 'cwd').mockReturnValue(tempDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (dirname(resolve(tempDir)) === resolve(tmpdir()) && basename(tempDir).startsWith('jp-harness-test-')) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('balances POS distribution across all 260 JLPT units without losing or duplicating vocab', () => {
    const n405 = readUnit('N4/N4-05');
    for (const p of [1, 2]) {
      const scope = splitUnit(n405, p);
      const verbs = scope.vocab.filter((v) => (v.cluster || '').includes('动词')).length;
      const adjs = scope.vocab.filter((v) => (v.cluster || '').includes('形容词')).length;
      const nouns = scope.vocab.filter((v) => (v.cluster || '').includes('名词')).length;
      expect(verbs, `N4-05 P${p} verbs`).toBeGreaterThanOrEqual(3);
      expect(adjs, `N4-05 P${p} adjs`).toBeGreaterThanOrEqual(1);
      expect(nouns, `N4-05 P${p} nouns`).toBeGreaterThanOrEqual(6);
    }

    for (const meta of catalog) {
      const unit = readUnit(`${meta.level}/${meta.unit_id}`);
      const parts = partCount(unit.counts);
      const collected: string[] = [];
      for (let p = 1; p <= parts; p++) {
        const s = splitUnit(unit, p);
        collected.push(...s.vocab.map((v) => v.id));
      }
      expect(new Set(collected).size).toBe(unit.vocab.length);
      expect(collected.length).toBe(unit.vocab.length);
    }

    const audit = auditCatalogPartitions(root);
    expect(audit.totalUnits).toBe(270);
    expect(audit.totalParts).toBeGreaterThanOrEqual(540);
    expect(audit.totalZeroVerbPartsInMultiVerbUnits).toBe(0);
    expect(selectCourseArchetype('N0')).toBe('beginner_onboarding');
    expect(selectCourseArchetype('N5')).toBe('transactional_survival');
    expect(selectCourseArchetype('N3')).toBe('register_bridge');
    expect(selectCourseArchetype('N1')).toBe('discourse_pragmatics');
  });

  it('handles bracketed repeated-particle blanks, verb conjugations, and i+1 lexical gating in Gate B', () => {
    const blank = extractTargetBlank({ markedJa: '日曜日に友達と公園[に]行きます。' });
    expect(blank).toEqual({
      fullJa: '日曜日に友達と公園に行きます。',
      maskedJa: '日曜日に友達と公園（　）行きます。',
      key: 'に',
    });
    const ambiguous = extractTargetBlank({ ja: '日曜日に公園に行きます。', key: 'に' });
    expect('error' in ambiguous).toBe(true);

    expect(matchesVocabLemma('動かない', '動く', 'うごく')).toBe(true);
    expect(matchesVocabLemma('買いたかった', '買う', 'かう')).toBe(true);
    expect(matchesVocabLemma('高くない', '高い', 'たかい')).toBe(true);
    expect(matchesVocabLemma('食べる', '動く', 'うごく')).toBe(false);

    const clean = auditLexicalCompliance(
      ['明日、駅で友達に会います。', 'この機械が動かないんです。'],
      'N4',
      root,
      ['機械'],
    );
    expect(clean.outOfLevelTokens).toEqual([]);
    expect(clean.dirtyScriptLines).toEqual([]);

    const violation = auditLexicalCompliance(
      ['中止を余儀なくされました。', '同情を禁じ得ない。'],
      'N4',
      root,
    );
    expect(violation.outOfLevelTokens.length).toBeGreaterThanOrEqual(1);
    expect(violation.complianceRate).toBeLessThan(1);

    const dirty = auditLexicalCompliance(['这是中文简化字测试。'], 'N4', root);
    expect(dirty.dirtyScriptLines.length).toBe(1);
  });

  it('catches same-speaker ambiguous listening distractors and estimates realistic pacing in Gate A', () => {
    const lines = [
      { speaker: '林', role: 'A', ja: '機械が動かないんです。', zh: '机器不能用了。' },
      { speaker: '駅員', role: 'B', ja: '隣の窓口を使ってください。', zh: '请用旁边的窗口。' },
      { speaker: '林', role: 'A', ja: '東京は初めてなんです。', zh: '我是第一次来东京。' },
    ];
    const bad = auditJapaneseMcqHeuristics({
      stemJa: '',
      promptZh: '林一开始说了什么？',
      key: '机器不能用了',
      wrong: ['我是第一次来东京。', '他坐错了车'],
      isJapaneseChoices: false,
      dialogueLines: lines,
      evidenceLines: [1],
    });
    expect(bad.ok).toBe(false);
    expect(bad.reasons.join('')).toContain('同一说话人');

    const good = auditJapaneseMcqHeuristics({
      stemJa: '',
      promptZh: '林最终应该去哪里？',
      key: '旁边的窗口',
      wrong: ['东出口外面', '回家等消息'],
      isJapaneseChoices: false,
      dialogueLines: lines,
      evidenceLines: [1, 2],
    });
    expect(good.ok).toBe(true);

    const course = buildLectureCourse(readUnit('N4/N4-01'), 1, catalog);
    const pacing = simulateLessonPacing(buildLectureSlides(course));
    expect(pacing.totalEstimatedMinutes).toBeGreaterThan(20);
    expect(pacing.activeStudentRatio).toBeGreaterThan(0.2);
  });

  it('runs the 4-stage DAG with surgical repairs, checkpoint resume, and compiles both Lecture & Tutor views', async () => {
    const unit = readUnit('N4/N4-05');
    const prevUnit = readUnit('N4/N4-04');
    const baseCourse = buildLectureCourse(unit, 2, catalog);
    const { caller, getStageCalls } = buildMockCaller({
      injectN1Once: true,
      injectAmbiguousFirstGap: true,
    });

    const { artifact, course } = await runJapaneseLessonHarness({
      unit,
      part: 2,
      catalog,
      prevUnit,
      baseCourse,
      curriculumRoot: root,
      caller,
      signal: new AbortController().signal,
      resumeCheckpoints: false,
      dataDir: tempDir,
    });

    // Checkpoints persisted
    const dir = harnessDirFor('N4-05', 2, tempDir);
    for (const f of ['0_partition.json', '1_blueprint.json', '2_discourse.json', '3_activities.json', '4_artifact.json', 'artifact.json']) {
      expect(existsSync(join(dir, f)), f).toBe(true);
    }

    expect(artifact.partition.posBalance.verbs).toBeGreaterThanOrEqual(3);
    expect(artifact.scorecard.i1LexicalComplianceRate).toBe(1);
    expect(artifact.scorecard.provenance.aiRepaired).toBeGreaterThanOrEqual(2);
    expect(artifact.scorecard.overallScore).toBeGreaterThanOrEqual(60);

    // Lecture view compilation checks
    const slides = buildLectureSlides(course);
    expect([...new Set(slides.map(period))].join(',')).toBe('0,1,2,3,4,5,6');
    expect(slides.filter((s) => question(s)?.round === 'speaking')).toHaveLength(12);
    expect(slides.some((s) => s.kind === 'paired_examples')).toBe(true);
    expect(course.program?.harness?.archetype).toBe('transactional_survival');
    expect(course.dialogue.listeningChecks.every((c) => c.ai)).toBe(true);
    for (const slide of slides) {
      for (const cue of slide.cues) {
        expect(/[词动义语译讲题课这们吗呢宾场]/u.test(cue.jaOnlyText), `${slide.id}: ${cue.jaOnlyText}`).toBe(false);
      }
    }

    // Tutor view compilation checks (owner gets AI artifact, shared stays deterministic local)
    const ownerLoaded = await loadWorkspaceUnit('N4-05', 2, 'owner');
    const sharedLoaded = await loadWorkspaceUnit('N4-05', 2, 'shared');
    expect(ownerLoaded?.hasAiArtifact).toBe(true);
    expect(sharedLoaded?.hasAiArtifact).toBe(false);
    expect(lessonSchema.safeParse(ownerLoaded!.instantLesson).success).toBe(true);
    expect(ownerLoaded!.instantLesson.sections[1].examples[0].speaker).toBe('核心词');
    expect(ownerLoaded!.instantLesson.sections[4].examples[0].ja).toBe(artifact.discourse.lines[0].ja);
    const directCompiled = compileArtifactToTutorLesson(artifact, unit, sharedLoaded!.instantLesson, []);
    expect(directCompiled.sections[3].exercises!.length).toBeGreaterThanOrEqual(1);

    // Checkpoint resume reuses Stage 1..3 cleanly without redrafting
    const beforeResumeCalls = getStageCalls();
    const resumedStageCalls: string[] = [];
    const resumeCaller: HarnessModelCaller = async (req) => {
      resumedStageCalls.push(req.stageName);
      return caller(req);
    };
    await runJapaneseLessonHarness({
      unit,
      part: 2,
      catalog,
      prevUnit,
      baseCourse,
      curriculumRoot: root,
      caller: resumeCaller,
      signal: new AbortController().signal,
      resumeCheckpoints: true,
      dataDir: tempDir,
    });
    expect(resumedStageCalls.includes('blueprint')).toBe(false);
    expect(resumedStageCalls.includes('discourse')).toBe(false);
    expect(resumedStageCalls.some((s) => s.startsWith('activities-'))).toBe(false);
    expect(beforeResumeCalls).toBeGreaterThan(0);
  });

  it('streams harness generation via lecture-script API and restores cached artifact for both views', async () => {
    const { caller } = buildMockCaller();
    callLLM.mockImplementation(async ({ system, prompt }: { system: string; prompt: string }) => {
      const input = JSON.parse(prompt) as Record<string, unknown>;
      const stageName = system.includes('蓝图架构师')
        ? 'blueprint'
        : system.includes('主语篇与对比板书')
          ? 'discourse'
          : input.phase === 'grammar-review'
            ? 'gate-c-audit'
            : String(input.instruction || '').includes('只修复')
              ? 'repair-1'
              : 'activities-1';
      return { text: JSON.stringify(await caller({ stageName, system, input })) };
    });

    const req = new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
      method: 'POST',
      body: JSON.stringify({
        unitId: 'N4-05',
        part: 2,
        engine: 'ai',
        fullPrep: true,
        harness: true,
        stream: true,
      }),
    });
    const res = await POST(req, { params: Promise.resolve({ action: 'lecture-script' }) });
    const events = (await res.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(events.some((e) => typeof e.progress === 'string' && e.progress.includes('Stage 1'))).toBe(true);
    expect(events.some((e) => typeof e.progress === 'string' && e.progress.includes('Stage 4'))).toBe(true);
    const done = events.at(-1);
    expect(done.result.course.program.harness.archetype).toBe('transactional_survival');

    const callsAfterGen = callLLM.mock.calls.length;
    const restoreRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({
          unitId: 'N4-05',
          part: 2,
          engine: 'local',
          preferCachedAi: true,
        }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    const restored = await restoreRes.json();
    expect(restored.result.course.program.harness.overallScore).toBe(
      done.result.course.program.harness.overallScore,
    );
    expect(callLLM.mock.calls.length).toBe(callsAfterGen);

    const tutor = await loadWorkspaceUnit('N4-05', 2, 'owner');
    expect(tutor?.hasAiArtifact).toBe(true);
  });

  it('classifies grammar register coherently and attaches contrast companions on thin 1-grammar parts', () => {
    const n101 = readUnit('N1/N1-01');
    const n303 = readUnit('N3/N3-03');
    const n1p1 = buildUnitPartitionPlan(n101, 1, catalog, null);
    const n1p2 = buildUnitPartitionPlan(n101, 2, catalog, null);
    const n3p2 = buildUnitPartitionPlan(n303, 2, catalog, null);

    expect(n1p1.grammarTargets[0].title).toBe('か否か');
    expect(classifyGrammarRegister(n101.grammar[0], 'N1')).toBe('formal_written');
    expect(n1p1.grammarTargets[0].register).toBe('formal_written');
    expect(n1p1.contrastCompanions.length).toBeGreaterThanOrEqual(1);

    expect(n1p2.grammarTargets[0].title).toBe('ぞ・ぜ');
    expect(classifyGrammarRegister(n101.grammar[1], 'N1')).toBe('casual_spoken');
    expect(n1p2.grammarTargets[0].register).toBe('casual_spoken');
    expect(n1p2.registerMode).toBe('dual_register_container');
    expect(n1p2.contrastCompanions.length).toBeGreaterThanOrEqual(1);

    expect(n3p2.registerMode).toBe('dual_register_container');
    expect(n3p2.grammarTargets.some((g) => g.register === 'formal_written')).toBe(true);
    expect(n3p2.contrastCompanions.length).toBeGreaterThanOrEqual(1);

    const audit = auditCatalogPartitions(root);
    const n1Stat = audit.levels.find((l) => l.level === 'N1')!;
    const n3Stat = audit.levels.find((l) => l.level === 'N3')!;
    expect(n1Stat.singleGrammarParts).toBeGreaterThan(0);
    expect(n3Stat.dualRegisterParts).toBe(n3Stat.parts);
  });

  function buildGenericArchetypeCaller(
    recorded: { stageName: string; input: Record<string, unknown> }[],
  ): HarnessModelCaller {
    return async ({ stageName, input }) => {
      recorded.push({ stageName, input });
      if (stageName === 'blueprint') {
        const partition = input.partition as ReturnType<typeof buildUnitPartitionPlan>;
        return {
          goalZh: `课末能准确辨析并运用「${partition.grammarTargets.map((g) => g.title).join('・')}」。`,
          openingJa: '今日は言葉の使い方と場面の違いを学びましょう。',
          openingZh: '今天来学习表达用法和场合差异。',
          closeJa: '今日の形を自分の場面でも使ってみましょう。',
          closeZh: '试着把今天的表达用在自己的场景里。',
          coreVocabIds: partition.coreVocab.map((v) => v.id),
          outOfScopeZh: ['不展开超纲文言体系。'],
          storyWorld: {
            settingZh: '林和佐藤在公司核对通知与会议安排。',
            roleA: '林',
            roleB: '佐藤',
            initialGoalZh: '确认书面通知里的核心要求。',
            complicationZh: '会议临时改到下午，而且有一个条件需要重新说明。',
            resolutionZh: '两人对照通知核对后，决定按新时间推进。',
            transferSettingZh: '向新部门的负责人书面汇报调整后的方案。',
            allowedStoryNounsJa: ['会議', '案内', '計画', '通知', '予定', '部署', '部長', '資料'],
          },
          encounterPlan: partition.grammarTargets.map((g) => ({
            itemId: g.id,
            itemKind: 'grammar',
            label: g.title,
            noticingFocusZh: '在书面材料与对话中比较语体差异',
            controlledFocusZh: '完成精确接续与语体改写',
            interleavedTrapZh: '避免混淆口语和正式书面用法',
            transferTaskZh: '在汇报场景独立输出',
          })),
        };
      }
      if (stageName === 'discourse') {
        const partition = input.partition as ReturnType<typeof buildUnitPartitionPlan>;
        const g0 = partition.grammarTargets[0];
        const comp = partition.contrastCompanions[0];
        const isN1 = g0.title.includes('か否か');
        const pat = isN1 ? 'か否か' : g0.title.replace(/[〜～~]/gu, '');
        return {
          title: '会議の案内と確認',
          sceneZh: '林和佐藤核对书面通知内容并处理临时变更。',
          complicationTurnIndex: 3,
          writtenNote: {
            labelZh: isN1 ? '社内正式通知' : '会議メモ',
            ja: `${g0.exampleJa}。来週の予定を改めて確認します。`,
            zh: `${g0.exampleZh}。下周的安排将再次确认。`,
            paragraphs: [
              {
                ja: g0.exampleJa,
                zh: g0.exampleZh,
                focusNoteZh: `注意「${pat}」的正式语体接续。`,
              },
              {
                ja: '細かい時間は明日の朝に連絡します。',
                zh: '具体时间明天早上通知。',
                focusNoteZh: '与口头讨论里的临时变更形成对照。',
              },
            ],
            registerTipZh: '请对比正式书面措辞与下方口语讨论的差别。',
          },
          lines: [
            { speaker: '林', role: 'A', ja: '明日の会議の資料を見ましたか。', kana: 'あしたのかいぎのしりょうをみましたか。', zh: '你看了明天的会议资料吗？', grammarNote: '开场确认。' },
            { speaker: '佐藤', role: 'B', ja: 'はい、朝の九時からですね。', kana: 'はい、あさのくじからですね。', zh: '看了，是早上九点开始对吧。', grammarNote: '确认原计划。' },
            { speaker: '林', role: 'A', ja: 'すみません、午後に変わりました。', kana: 'すみません、ごごにかわりました。', zh: '抱歉，改到下午了。', grammarNote: '中段条件变更。' },
            { speaker: '佐藤', role: 'B', ja: 'そうですか。すぐ部長に話します。', kana: 'そうですか。すぐぶちょうにはなします。', zh: '这样啊，我马上告诉部长。', grammarNote: '应对变更。' },
            { speaker: '林', role: 'A', ja: 'はい、お願いします。', kana: 'はい、おねがいします。', zh: '好的，拜托了。', grammarNote: '收尾致意。' },
            { speaker: '佐藤', role: 'B', ja: 'じゃあ、あとでまた連絡します。', kana: 'じゃあ、あとでまたれんらくします。', zh: '那稍后再联系。', grammarNote: '确认后续行动。' },
          ],
          grammarGuides: partition.grammarTargets.map((g) => ({
            id: g.id,
            teacherTipZh: `辨析「${g.title}」的语体与接续限制。`,
            teacherTipJa: `「${pat}」の使い方と硬さに気をつけてください。`,
            teacherTipTranslationZh: `注意「${g.title}」的用法与正式度。`,
            examples: [
              { ja: g.exampleJa, zh: g.exampleZh },
              { ja: `明日行く${pat}はまだ分かりません。`, zh: '明天是否去还不知道。' },
            ],
            comparisons: [
              {
                left: { ja: g.exampleJa, zh: g.exampleZh, focus: pat },
                right: {
                  ja: comp?.exampleJa || '明日行くかどうか確認します。',
                  zh: comp?.exampleZh || '确认明天去不去。',
                  focus: comp?.title || 'かどうか',
                },
                differenceZh: '比较正式书面与日常口语表达差异。',
                differenceJa: '書き言葉と話し言葉の違いを比べます。',
              },
              {
                left: { ja: `会議を開く${pat}を話します。`, zh: '讨论是否召开会议。', focus: pat },
                right: { ja: `会議を開くことを確認します。`, zh: '确认召开会议。', focus: 'こと' },
                differenceZh: '一个保留选择判断，一个指既定事项。',
                differenceJa: '選択か事実かの違いです。',
              },
            ],
          })),
          vocabCollocations: partition.coreVocab.map((v) => ({
            id: v.id,
            ja: `${v.word}を 確認する`,
            kana: `${v.reading}を かくにんする`,
            zh: `确认${v.meaningZh}`,
          })),
        };
      }
      if (stageName === 'discourse-refine') {
        return { items: [] };
      }
      if (stageName === 'gate-c-audit') {
        const qs = input.questions as { n: number; options: { choice: string }[] }[];
        return {
          items: qs.map((q) => ({
            n: q.n,
            fair: true,
            options: q.options.map((o) => {
              const ok = o.choice === 'か否か' || o.choice === 'すなわち';
              return {
                choice: o.choice,
                plausible: true,
                fits: ok,
                zh: ok ? '符合正式语体与句意。' : '语体或接续不符合此处语境。',
                ja: ok ? 'この場面と形に合います。' : 'この場面には合いません。',
              };
            }),
          })),
        };
      }
      const slots = input.slots as {
        n: number;
        kind: string;
        target: string;
        meaning?: string;
      }[];
      const prior = input.priorWaveContext as
        | { vocabSentences?: { word: string }[] }
        | undefined;
      const recycledWord = prior?.vocabSentences?.[0]?.word || '';
      const vocabPool = (input.vocab as string[]) || [];
      return {
        items: slots.map((slot) => {
          const { n, kind, target } = slot;
          const isN1 = target.includes('か否か');
          const pat = isN1 ? 'か否か' : 'すなわち';
          const pickVocab = vocabPool[n % Math.max(1, vocabPool.length)] || recycledWord;
          const why = `第${n}题考查语体与搭配。`;
          const whyJa = `${n}番は場面に合う形です。`;
          if (kind === 'listen') {
            return {
              n,
              evidenceLines: [1, 3],
              quote: '午後に変わりました',
              zh: `第${n}问：结合通知与对话，会议时间发生了什么变化？`,
              key: '从早上改到了下午',
              wrong: ['会议取消了', '地点改到了车站'],
              why,
              whyJa,
            };
          }
          if (kind === 'role') {
            return {
              n,
              zh: `第${n}轮回应。`,
              partnerJa: `${n}番の資料と${pickVocab}を確認しますか。`,
              partnerZh: `要确认第${n}份资料吗？`,
              ja: isN1
                ? `${n}番の案を使う${pat}、${pickVocab}を見て決めます。`
                : `つまり、${n}番の${pickVocab}、${pat}明日の予定です。`,
              why,
              whyJa,
            };
          }
          if (kind === 'word') {
            return {
              n,
              markedJa: `毎日${n}回[${target}]を確認します。`,
              say: '仕事で使う言葉です。',
              zh: '工作里经常用的表达。',
              why,
              whyJa,
            };
          }
          if (kind === 'open') {
            return {
              n,
              zh: `第${n}项：按要求改写或表达。`,
              ja: isN1
                ? `${n}番の案を行う${pat}は、${pickVocab}を見て決めます。`
                : `${n}番の計画、${pat}${pickVocab}の予定を見直します。`,
              why,
              whyJa,
            };
          }
          return {
            n,
            markedJa: isN1
              ? `${n}番の${pickVocab}を使う[${pat}]は明日決めます。`
              : `${n}番の目標、[${pat}]${pickVocab}の確認を先にします。`,
            zh: `第${n}题：选出最符合正式语体的表达。`,
            key: pat,
            wrong: isN1 ? ['かどうか', 'ばかり'] : ['それとも', 'じゃない'],
            why,
            whyJa,
          };
        }),
      };
    };
  }

  it('compiles distinct archetype topologies for N4, N3, and N1, threads 3 waves sequentially, and regulates 60-min pacing budget', async () => {
    // 1. N3-03 Part 2 (register_bridge, 1 grammar)
    const n3Calls: { stageName: string; input: Record<string, unknown> }[] = [];
    const n3Unit = readUnit('N3/N3-03');
    const n3Base = buildLectureCourse(n3Unit, 2, catalog);
    const n3Res = await runJapaneseLessonHarness({
      unit: n3Unit,
      part: 2,
      catalog,
      baseCourse: n3Base,
      curriculumRoot: root,
      caller: buildGenericArchetypeCaller(n3Calls),
      signal: new AbortController().signal,
      dataDir: tempDir,
    });
    const n3Slides = buildLectureSlides(n3Res.course);
    expect(n3Res.course.program?.topology?.archetype).toBe('register_bridge');
    expect(n3Slides.some((s) => s.kind === 'inflection_board')).toBe(false);
    expect(n3Slides.filter((s) => s.kind === 'discourse_board').length).toBeGreaterThanOrEqual(2);
    expect(n3Slides.some((s) => s.kind === 'contrast_board')).toBe(true);
    expect([...new Set(n3Slides.map(period))].join(',')).toBe('0,1,2,3,4,5,6');
    for (const s of n3Slides) {
      for (const c of s.cues) {
        expect(/[词动义语译讲题课这们吗呢宾场]/u.test(c.jaOnlyText), `${s.id}: ${c.jaOnlyText}`).toBe(false);
      }
    }

    // Verify 3-wave sequential context threading
    const w2Call = n3Calls.find((c) => c.stageName === 'activities-wave-2');
    const w3Call = n3Calls.find((c) => c.stageName === 'activities-wave-3');
    expect(
      ((w2Call?.input.priorWaveContext as { vocabSentences?: unknown[] } | undefined)?.vocabSentences?.length ?? 0),
    ).toBeGreaterThan(0);
    expect(
      ((w3Call?.input.priorWaveContext as { repairedTraps?: unknown[] } | undefined)?.repairedTraps?.length ?? 0),
    ).toBeGreaterThan(0);
    expect(
      ((w3Call?.input.priorWaveContext as { listeningFocus?: unknown[] } | undefined)?.listeningFocus?.length ?? 0),
    ).toBeGreaterThanOrEqual(3);
    expect(n3Res.artifact.scorecard.crossPhaseBindingRate).toBeGreaterThan(0);

    // Verify 60-min core pacing budget regulation & bonus extension pool
    expect(n3Res.artifact.scorecard.pacing.totalEstimatedMinutes).toBeGreaterThanOrEqual(40);
    expect(n3Res.artifact.scorecard.pacing.totalEstimatedMinutes).toBeLessThanOrEqual(60);
    expect(n3Res.artifact.scorecard.pacing.activeStudentRatio).toBeGreaterThanOrEqual(0.45);
    expect(n3Res.artifact.scorecard.pacing.withinBudget).toBe(true);

    // Explicitly verify regulator demotes secondary reinforcement items while protecting exit/listen/backup
    const tightened = regulateCorePacingBudget({
      activities: n3Res.artifact.activities,
      buildSlidesForActivities: (acts) =>
        buildLectureSlides(
          compileArtifactToLectureCourse({ ...n3Res.artifact, activities: acts }, n3Base),
        ),
      targetMaxMinutes: Math.max(20, Math.floor(n3Res.artifact.scorecard.pacing.totalEstimatedMinutes - 6)),
      targetMinMinutes: 15,
    });
    const tightenedPacing = simulateLessonPacing(
      buildLectureSlides(
        compileArtifactToLectureCourse({ ...n3Res.artifact, activities: tightened }, n3Base),
      ),
    );
    expect(tightenedPacing.extensionBufferMinutes).toBeGreaterThan(0);
    expect(tightened.some((a) => a.drill.bonus === true)).toBe(true);
    expect(tightened.filter((a) => a.phase === 'exit' || a.phase === 'listen' || a.isBackup).every((a) => !a.drill.bonus)).toBe(true);

    // Verify practiceStats().mastered is reachable!
    const perfectLog: PracticeLog = emptyLog();
    for (const s of n3Slides) {
      perfectLog.seen[s.id] = true;
      const q = question(s);
      if (q && !q.bonus) {
        perfectLog.answers[q.id] = {
          mark: q.open ? 'self' : 'correct',
          answer: q.accept[0],
        };
      }
    }
    const stats = practiceStats(n3Slides, perfectLog);
    expect(stats.exit).toBeGreaterThanOrEqual(4);
    expect(stats.mastered).toBe(true);

    // 2. N1-01 Part 1 (discourse_pragmatics, 1 grammar)
    const n1Calls: { stageName: string; input: Record<string, unknown> }[] = [];
    const n1Unit = readUnit('N1/N1-01');
    const n1Base = buildLectureCourse(n1Unit, 1, catalog);
    const n1Res = await runJapaneseLessonHarness({
      unit: n1Unit,
      part: 1,
      catalog,
      baseCourse: n1Base,
      curriculumRoot: root,
      caller: buildGenericArchetypeCaller(n1Calls),
      signal: new AbortController().signal,
      dataDir: tempDir,
    });
    const n1Slides = buildLectureSlides(n1Res.course);
    expect(n1Res.course.program?.topology?.archetype).toBe('discourse_pragmatics');
    expect(n1Slides.some((s) => s.kind === 'inflection_board')).toBe(false);
    expect(n1Slides.filter((s) => s.kind === 'discourse_board').length).toBeGreaterThanOrEqual(2);
    expect(n1Slides.some((s) => s.kind === 'contrast_board')).toBe(true);
    expect(n1Res.course.program?.topology?.listeningPasses).toHaveLength(3);
    expect([...new Set(n1Slides.map(period))].join(',')).toBe('0,1,2,3,4,5,6');
    expect(n1Res.artifact.scorecard.pacing.totalEstimatedMinutes).toBeLessThanOrEqual(60);

    // Verify N4-05 still keeps targeted inflection_board
    const n4Unit = readUnit('N4/N4-05');
    const n4Base = buildLectureCourse(n4Unit, 2, catalog);
    const n4Res = await runJapaneseLessonHarness({
      unit: n4Unit,
      part: 2,
      catalog,
      baseCourse: n4Base,
      curriculumRoot: root,
      caller: buildMockCaller().caller,
      signal: new AbortController().signal,
      dataDir: tempDir,
    });
    expect(buildLectureSlides(n4Res.course).some((s) => s.kind === 'inflection_board')).toBe(true);
  });

  it('runs beginner_onboarding archetype end-to-end for N0-02 (no 4-form table) and N0-10 (unlocks full table)', async () => {
    const n002Calls: { stageName: string; input: Record<string, unknown> }[] = [];
    const n002Unit = readUnit('N0/N0-02');
    const n002Base = buildLectureCourse(n002Unit, 1, catalog);
    const n002Res = await runJapaneseLessonHarness({
      unit: n002Unit,
      part: 1,
      catalog,
      baseCourse: n002Base,
      curriculumRoot: root,
      caller: buildGenericArchetypeCaller(n002Calls),
      signal: new AbortController().signal,
      dataDir: tempDir,
    });
    expect(n002Res.course.program?.topology?.archetype).toBe('beginner_onboarding');
    const n002Slides = buildLectureSlides(n002Res.course);
    expect(n002Slides.some((s) => s.kind === 'inflection_board')).toBe(false);
    expect(n002Slides.some((s) => s.kind === 'discourse_board' && s.phaseLabel.includes('零基础积木导学'))).toBe(true);
    const loadedTutor = await loadWorkspaceUnit('N0-02', 1, 'shared');
    expect(loadedTutor).not.toBeNull();
    const tutorParsed = lessonSchema.safeParse(loadedTutor!.instantLesson);
    expect(tutorParsed.success).toBe(true);
    expect(loadedTutor!.outlineText).toContain('零基础导入边界');

    const n010Calls: { stageName: string; input: Record<string, unknown> }[] = [];
    const n010Unit = readUnit('N0/N0-10');
    const n010Base = buildLectureCourse(n010Unit, 1, catalog);
    const n010Res = await runJapaneseLessonHarness({
      unit: n010Unit,
      part: 1,
      catalog,
      baseCourse: n010Base,
      curriculumRoot: root,
      caller: buildGenericArchetypeCaller(n010Calls),
      signal: new AbortController().signal,
      dataDir: tempDir,
    });
    expect(n010Res.course.program?.topology?.archetype).toBe('beginner_onboarding');
    const n010Slides = buildLectureSlides(n010Res.course);
    expect(n010Slides.some((s) => s.kind === 'inflection_board')).toBe(true);

    // Verify 2-act grammar boards, paginated kanji/contrast boards, clean JA cues, and <=95 min N0 pacing
    for (const res of [n002Res, n010Res]) {
      const builtSlides = buildLectureSlides(res.course);
      expect(res.artifact.scorecard.pacing.totalEstimatedMinutes).toBeLessThanOrEqual(95);
      for (const pt of res.course.grammar.points) {
        const boards = builtSlides.filter((s) => s.kind === 'grammar_board' && s.board.id === pt.id);
        expect(boards.some((b) => b.kind === 'grammar_board' && b.act === 'rules')).toBe(true);
        const exBoards = boards.filter((b) => b.kind === 'grammar_board' && b.act === 'examples');
        expect(exBoards.length).toBeGreaterThanOrEqual(1);
        for (const eb of exBoards) {
          if (eb.kind !== 'grammar_board') continue;
          expect((eb.exampleSlice ?? []).length).toBeLessThanOrEqual(2);
          (eb.exampleSlice ?? []).forEach((_, idx) => {
            expect(eb.cues.some((c) => c.focusIndex === idx && c.pauseKind === 'repeat')).toBe(true);
          });
        }
      }
      for (const s of builtSlides) {
        if (s.kind === 'kanji_board') {
          expect(s.cards.length).toBeLessThanOrEqual(4);
          s.cards.forEach((_, idx) => {
            expect(s.cues.some((c) => c.focusIndex === idx)).toBe(true);
          });
        }
        if (s.kind === 'contrast_board') {
          expect(s.rows.length).toBeLessThanOrEqual(3);
          s.rows.forEach((_, idx) => {
            expect(s.cues.some((c) => c.focusIndex === idx)).toBe(true);
          });
        }
        for (const c of s.cues) {
          expect(/[词动义语译讲题课这们吗呢宾场]/u.test(c.jaOnlyText), `${s.id}: ${c.jaOnlyText}`).toBe(
            false,
          );
        }
      }
    }
  });
});
