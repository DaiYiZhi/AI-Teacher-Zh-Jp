import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { extractText } from 'unpdf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/japanese-classroom/[action]/route';
import {
  buildLectureCourse,
  buildLectureSlides,
  buildStarScramble,
} from '@/lib/japanese-classroom/lecture-course';
import { buildLecturePaper } from '@/lib/japanese-classroom/lecture-exercises';
import { renderLectureHandoutPdf } from '@/lib/japanese-classroom/lecture-pdf';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
} from '@/lib/japanese-classroom/workspace-bridge';

const { callLLM } = vi.hoisted(() => ({ callLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));

const read = (file: string) => JSON.parse(readFileSync('../' + file, 'utf8'));
const catalogJson = read('curriculum/index.json');
const index: WorkspaceUnitSummary[] = catalogJson.units;
const fonts = [
  'noto-serif-jp/files/noto-serif-jp-japanese-500-normal.woff2',
  'noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
].map((p) => readFileSync('node_modules/@fontsource/' + p));

describe('6-step Japanese Masterclass course & fundamentals engine', () => {
  it('builds complete 6-step courses with inflection warmup, 4-POS matrices, dialogues and ★ scrambles', () => {
    for (const uid of ['N5-01', 'N4-01', 'N3-05', 'N2-10', 'N1-08']) {
      const unit: WorkspaceUnitFile = read(`curriculum/${uid.slice(0, 2)}/${uid}.json`);
      const course = buildLectureCourse(unit, 1, index);
      expect(course.moduleTitle).toContain('章');
      expect(course.warmup.inflectionTable.length).toBeGreaterThanOrEqual(4);
      expect(course.warmup.drills.length).toBeGreaterThanOrEqual(3);
      expect(course.vocab.clusters.length).toBeGreaterThanOrEqual(1);
      expect(course.grammar.points.length).toBeGreaterThanOrEqual(1);
      expect(course.grammar.points.every((p) => p.connectionMatrix.length >= 2)).toBe(true);
      expect(course.dialogue.lines.length).toBeGreaterThanOrEqual(5);
      expect(new Set(course.dialogue.lines.map((l) => l.role))).toEqual(new Set(['A', 'B']));
      expect(course.fundamentals.inflection.length).toBeGreaterThanOrEqual(3);
      expect(course.fundamentals.connection.length).toBeGreaterThanOrEqual(1);
    }

    const star = buildStarScramble(
      'test-star',
      'gr-n4-235',
      '〜んです',
      'すみません、今日電車が遅れたんです。',
      '不好意思，今天电车晚点了。',
      '说明原因。',
      7,
    );
    expect(star).not.toBeNull();
    expect(star!.choices).toHaveLength(4);
    expect(star!.accept[0]).toBe(star!.starMeta!.orderedChunks[star!.starMeta!.starIndex]);
  });

  it('compiles big-screen auto-lecture slide decks with 100% pure Japanese ja_only scripts and classroom beats', () => {
    for (const uid of ['N5-01', 'N5-04', 'N4-01', 'N3-05', 'N2-10', 'N1-08']) {
      const unit: WorkspaceUnitFile = read(`curriculum/${uid.slice(0, 2)}/${uid}.json`);
      const course = buildLectureCourse(unit, 1, index);
      if (uid === 'N5-04') {
        const allItems = course.vocab.clusters.flatMap((c) => c.items);
        expect(allItems.find((v) => v.word === 'その')?.collocation.ja).toBe('その 本');
        expect(allItems.find((v) => v.word === '行く')?.collocation.ja).toBe('駅へ 行く');
        expect(allItems.find((v) => v.word === '一月')?.meaningZh).toBe('一个月');
      }
      const slides = buildLectureSlides(course);
      expect(slides.length).toBeGreaterThanOrEqual(14);
      const kinds = new Set(slides.map((s) => s.kind));
      expect(kinds.has('opening')).toBe(true);
      expect(kinds.has('inflection_board')).toBe(true);
      expect(kinds.has('vocab_chunk')).toBe(true);
      expect(kinds.has('grammar_board')).toBe(true);
      expect(kinds.has('dialogue_study')).toBe(true);
      expect(kinds.has('quiz_board')).toBe(true);
      expect(kinds.has('summary_board')).toBe(true);

      // Verify quiz slides have think -> revealAnswer beat sequence
      const quizSlides = slides.filter((s) => s.kind === 'quiz_board');
      expect(
        quizSlides.every(
          (q) =>
            q.cues[0]?.pauseKind === 'think' &&
            q.cues.some((c) => c.revealAnswer === true),
        ),
      ).toBe(true);

      // Verify inflection warmup cues speak 5 distinct unmerged forms with real >= 360ms silence pauses
      const infSlide = slides.find((s) => s.kind === 'inflection_board');
      expect(infSlide).toBeDefined();
      for (const cue of infSlide!.cues.slice(1)) {
        expect(cue.jaOnlyLines).toHaveLength(5);
        expect(
          cue.jaOnlyLines!.every((l) => l.noMerge && (l.pauseAfterMs ?? 0) >= 360),
        ).toBe(true);
      }

      // Verify jaOnlyText never leaks simplified Chinese meta-characters (including 宾/场) into Japanese TTS
      for (const slide of slides) {
        for (const cue of slide.cues) {
          expect(cue.jaOnlyText.length).toBeGreaterThan(1);
          expect(/[词动义语译讲题课这们吗呢宾场]/u.test(cue.jaOnlyText), `${uid} ${slide.id}: ${cue.jaOnlyText}`).toBe(
            false,
          );
        }
      }
    }
  });

  it('exports a searchable A4 Masterclass board handout PDF', async () => {
    const unit: WorkspaceUnitFile = read('curriculum/N4/N4-01.json');
    const course = buildLectureCourse(unit, 1, index);
    const bytes = await renderLectureHandoutPdf(course, fonts);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    for (const p of doc.getPages()) {
      expect([p.getWidth(), p.getHeight()]).toEqual(PageSizes.A4);
    }
    const extracted = (await extractText(bytes)).text.join('\n');
    expect(extracted).toContain('大课板书讲义');
    expect(extracted).toContain('说明情况与礼貌求助');
    expect(extracted).toContain('んです');
  }, 20000);
});

describe('lecture-script and lecture-ask API actions', () => {
  const root = resolve('..');
  let dir: string;

  beforeEach(async () => {
    callLLM.mockReset();
    dir = await mkdtemp(join(tmpdir(), 'jp-masterclass-'));
    vi.stubEnv('JP_CURRICULUM_ROOT', root);
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (dirname(resolve(dir)) === resolve(tmpdir()) && basename(dir).startsWith('jp-masterclass-')) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('serves local course immediately without LLM, caches valid AI deep prep, and answers raise-hand questions', async () => {
    const localRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N4-01', part: 1, engine: 'local' }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    const localJson = await localRes.json();
    expect(localRes.status).toBe(200);
    expect(localJson.result.course.unitId).toBe('N4-01');
    expect(callLLM).not.toHaveBeenCalled();

    callLLM.mockResolvedValueOnce({
      text: JSON.stringify({
        title: '车站窗口求助新对话',
        sceneZh: '林在车站向工作人员说明机器不动的原因。',
        lines: [
          { speaker: '林', role: 'A', ja: 'すみません、機械が動かないんです。', kana: 'すみません、きかいがうごかないんです。', zh: '不好意思，机器不动了。', grammarNote: '自动词配が接んです。', patternBadge: '〜んです' },
          { speaker: '駅員', role: 'B', ja: '今故障なんです。隣の窓口を使ってください。', kana: 'いまこしょうなんです。となりのまどぐちをつかってください。', zh: '现在故障了，请用旁边窗口。', grammarNote: '名词加な接んです。', patternBadge: 'なんです' },
          { speaker: '林', role: 'A', ja: '初めてだから、場所が分からないんです。', kana: 'はじめてだから、ばしょがわからないんです。', zh: '因为是第一次，不知道地方。', grammarNote: 'だから表原因。', patternBadge: 'から' },
          { speaker: '駅員', role: 'B', ja: '近いですから、すぐそこですよ。', kana: 'ちかいですから、すぐそこですよ。', zh: '因为很近，就在那边。', grammarNote: '礼貌体接から。', patternBadge: 'から' },
          { speaker: '林', role: 'A', ja: '今急いでいるんですが、案内所もありますか。', kana: 'いまいそいでいるんですが、あんないじょもありますか。', zh: '我现在有点急，也有问讯处吗？', grammarNote: 'んですが铺垫提问。', patternBadge: 'んですが' },
          { speaker: '駅員', role: 'B', ja: 'はい、出口の前にありますよ。', kana: 'はい、でぐちのまえにありますよ。', zh: '有的，在出口前面。', grammarNote: '存在句にあります。' },
        ],
        grammarTips: [{ id: 'gr-n4-235', teacherTipZh: '重点记住名词和な形容词现在肯定必须加「な」再接「んです」。' }],
      }),
    });

    const aiRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N4-01', part: 1, engine: 'ai' }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    const aiJson = await aiRes.json();
    expect(aiRes.status).toBe(200);
    expect(aiJson.result.course.aiEnhanced).toBe(true);
    expect(aiJson.result.course.dialogue.title).toBe('车站窗口求助新对话');
    expect(callLLM).toHaveBeenCalledTimes(1);

    // Second request hits disk cache without calling LLM again
    const cachedRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N4-01', part: 1, engine: 'ai' }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    expect((await cachedRes.json()).result.course.dialogue.title).toBe('车站窗口求助新对话');
    expect(callLLM).toHaveBeenCalledTimes(1);

    // Test lecture-ask Q&A endpoint in Full-Japanese (ja_only) mode
    callLLM.mockResolvedValueOnce({
      text: JSON.stringify({
        jaReply: '「故障」は名詞ですから、現在肯定の形では「だ」を「な」に変えて「故障なんです」と言います。',
        zh: '因为「故障」是名词，现在肯定普通形原本是「故障だ」，接「んです」时规则要求把「だ」换成「な」。',
        jaExample: '今日は休みなんです。',
        jaKana: 'きょうはやすみなんです。',
        jaZh: '今天是休息日。',
        keyTakeaway: '名词/な形现在肯定 + な + んです',
      }),
    });
    const askRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-ask', {
        method: 'POST',
        body: JSON.stringify({
          unitId: 'N4-01',
          part: 1,
          step: 'grammar',
          teachingMode: 'ja_only',
          focusContext: '句型 〜んです',
          question: '为什么故障后面要加な？',
        }),
      }),
      { params: Promise.resolve({ action: 'lecture-ask' }) },
    );
    const askJson = await askRes.json();
    expect(askRes.status).toBe(200);
    expect(askJson.result.jaReply).toContain('故障なんです');
    expect(askJson.result.keyTakeaway).toContain('な + んです');
  });

  it('tolerates null/greeting LLM fields, syncs blind-listening & scrambles & slides, supports force refresh, and surfaces AI failures', async () => {
    callLLM.mockResolvedValueOnce({
      text: JSON.stringify({
        title: '椅子の上の上着',
        sceneZh: '下班时，林和田中在办公室收拾外套和书本。',
        lines: [
          { speaker: '林', role: 'a', ja: '田中さん、もう帰りますか。', kana: null, zh: '田中，现在回去吗？', grammarNote: '', patternBadge: null },
          { speaker: '田中', role: 'b', ja: 'はい。地下鉄で帰ります。', kana: 'はいちかてつでかえります', zh: '嗯，坐地铁回去。', grammarNote: 'で表示交通工具。', patternBadge: 'で' },
          { speaker: '林', ja: 'その椅子の上に私の上着がありますか。', kana: null, zh: '那把椅子上有我的外套吗？', grammarNote: 'に标记存在位置，が标记新信息主语。', patternBadge: 'に・が' },
          { speaker: '田中', ja: 'あ、上着の下に私の本があります。', kana: null, zh: '哦，外套下面有我的书。', grammarNote: '上着の下に＋本があります。', patternBadge: 'が' },
          { speaker: '田中', ja: 'その本をかばんに入れますね。', kana: null, zh: '我把那本书放进包里。', grammarNote: 'を标记动作对象。', patternBadge: 'を' },
        ],
        grammarTips: [
          {
            id: 'gr-n5-69',
            teacherTipZh: '新发现的事物作主语时直接用「名词 + が」，不要混用话题「は」。',
            teacherTipJa: '新しい情報を言うときは、名詞のあとに「が」をつけます。',
            teacherTipTranslationZh: '表达新信息时，在名词后面加「が」。',
          },
        ],
      }),
    });

    const prepRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N5-04', part: 1, engine: 'ai' }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    const prepJson = await prepRes.json();
    expect(prepRes.status).toBe(200);
    const prepared: ReturnType<typeof buildLectureCourse> = prepJson.result.course;
    expect(prepared.aiEnhanced).toBe(true);
    expect(prepared.dialogue.title).toBe('椅子の上の上着');
    // Blind-listening quiz MUST ask about the new AI dialogue (林 or 田中), never stale fallback 佐藤!
    expect(prepared.dialogue.listeningChecks[0].prompt.zh).not.toContain('佐藤');
    expect(
      prepared.dialogue.lines.some((l) =>
        prepared.dialogue.listeningChecks[0].prompt.zh.includes(l.speaker),
      ),
    ).toBe(true);
    // ★ Sentence ordering drills must be populated from the new AI dialogue sentences
    expect(prepared.fundamentals.scramble.length).toBeGreaterThanOrEqual(2);
    // Big-screen grammar slide must include both the Chinese teacherTipZh and pure Japanese teacherTipJa
    const slides = buildLectureSlides(prepared);
    const gSlide = slides.find((s) => s.id === 'slide-grammar-gr-n5-69');
    expect(gSlide?.cues[0].bilingual[0].text).toContain('新发现的事物作主语时');
    expect(gSlide?.cues[0].jaOnlyText).toContain('新しい情報を言うときは');
    expect(gSlide?.cues[0].jaOnlyLines.at(-1)?.translation).toBe('表达新信息时，在名词后面加「が」。');

    // Switching back with preferCachedAi restores the AI-prepared lecture without calling callLLM
    const switchBackRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N5-04', part: 1, engine: 'local', preferCachedAi: true }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    expect((await switchBackRes.json()).result.course.dialogue.title).toBe('椅子の上の上着');
    expect(callLLM).toHaveBeenCalledTimes(1);

    // Force regeneration overwrites disk cache with new LLM response
    callLLM.mockResolvedValueOnce({
      text: JSON.stringify({
        title: '図書館での勉強',
        sceneZh: '两人在图书馆找座位看书。',
        lines: [
          { speaker: '森', role: 'A', ja: '図書館に人がたくさんいますね。', zh: '图书馆里有很多人呢。', grammarNote: 'にいます表存在。', patternBadge: 'に' },
          { speaker: '李', role: 'B', ja: 'ええ。あそこに空いている席がありますよ。', zh: '是啊，那边有空座位。', grammarNote: 'が表新发现。', patternBadge: 'が' },
          { speaker: '森', role: 'A', ja: 'ここで日本語の本を読みます。', zh: '在这里读日语书。', grammarNote: 'で表动作场所，を表宾语。', patternBadge: 'で・を' },
          { speaker: '李', role: 'B', ja: '私も隣で勉強します。', zh: '我也在旁边学习。', grammarNote: 'で表动作场所。', patternBadge: 'で' },
        ],
      }),
    });
    const forcedRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N5-04', part: 1, engine: 'ai', force: true }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    expect((await forcedRes.json()).result.course.dialogue.title).toBe('図書館での勉強');
    expect(callLLM).toHaveBeenCalledTimes(2);

    // Failure during forced AI prep surfaces aiFailed: true + diagnostic notice instead of silent success
    callLLM.mockRejectedValueOnce(new Error('No model could be resolved'));
    const failRes = await POST(
      new NextRequest('http://localhost/api/japanese-classroom/lecture-script', {
        method: 'POST',
        body: JSON.stringify({ unitId: 'N5-04', part: 1, engine: 'ai', force: true }),
      }),
      { params: Promise.resolve({ action: 'lecture-script' }) },
    );
    const failJson = await failRes.json();
    expect(failJson.result.aiFailed).toBe(true);
    expect(failJson.result.notice).toContain('模型/TTS');
  });

  it('hides the 4-form inflection board for N0-01..N0-09, keeps pure JA cues, blocks unlearned exam verbs, and unlocks full board on N0-10', () => {
    for (let i = 1; i <= 9; i++) {
      const uid = `N0-${String(i).padStart(2, '0')}`;
      const unit: WorkspaceUnitFile = read(`curriculum/N0/${uid}.json`);
      const course = buildLectureCourse(unit, 1, index);
      expect(course.warmup.inflectionTable, uid).toHaveLength(0);
      expect(course.warmup.onboardingBoard, uid).toBeDefined();
      expect(
        course.vocab.clusters.flatMap((c) => c.items).every((v) => !v.forms),
        `${uid} vocab card must not expose 4-form spoiler button`,
      ).toBe(true);
      const slides = buildLectureSlides(course);
      expect(slides.some((s) => s.kind === 'inflection_board'), uid).toBe(false);
      expect(slides.some((s) => s.kind === 'discourse_board'), uid).toBe(true);
      for (const slide of slides) {
        for (const cue of slide.cues) {
          expect(/[词动义语译讲题课这们吗呢宾场]/u.test(cue.jaOnlyText), `${uid} ${slide.id}: ${cue.jaOnlyText}`).toBe(
            false,
          );
        }
      }
    }

    const n005Unit: WorkspaceUnitFile = read('curriculum/N0/N0-05.json');
    const paper = buildLecturePaper(
      { unitId: 'N0-05', part: 1, scope: 'lesson', count: 20, variant: 1 },
      index,
      new Map([['N0-05', n005Unit]]),
    );
    expect(
      paper.questions.every((q) => q.kind !== 'verb'),
      'N0-05 exam must not ask verb conjugations before they are unlocked',
    ).toBe(true);

    const n010Unit: WorkspaceUnitFile = read('curriculum/N0/N0-10.json');
    const n010Course = buildLectureCourse(n010Unit, 1, index);
    expect(n010Course.warmup.inflectionTable.length).toBeGreaterThanOrEqual(4);
    expect(buildLectureSlides(n010Course).some((s) => s.kind === 'inflection_board')).toBe(true);
  });

  it('splits grammar_board into rules and examples acts and paginates kanji/contrast boards with 1:1 spoken cues', () => {
    const n007Unit: WorkspaceUnitFile = read('curriculum/N0/N0-07.json');
    const n007Course = buildLectureCourse(n007Unit, 1, index);
    const slides = buildLectureSlides(n007Course);

    for (const pt of n007Course.grammar.points) {
      const boards = slides.filter((s) => s.kind === 'grammar_board' && s.board.id === pt.id);
      const ruleBoards = boards.filter((s) => s.kind === 'grammar_board' && s.act === 'rules');
      const exampleBoards = boards.filter((s) => s.kind === 'grammar_board' && s.act === 'examples');
      expect(ruleBoards).toHaveLength(1);
      expect(ruleBoards[0].id).toBe(`slide-grammar-${pt.id}`);
      const connCount = Math.min(3, (pt.connectionCards?.length ? pt.connectionCards : pt.connectionMatrix).length);
      for (let idx = 0; idx < connCount; idx++) {
        expect(ruleBoards[0].cues.some((c) => c.focusIndex === idx)).toBe(true);
      }

      expect(exampleBoards.length).toBeGreaterThanOrEqual(1);
      if (pt.pitfallZh.trim()) {
        expect(exampleBoards[0].cues.some((c) => c.focusIndex === 99)).toBe(true);
      }
      for (const eb of exampleBoards) {
        if (eb.kind !== 'grammar_board') continue;
        const exSlice = eb.exampleSlice ?? [];
        expect(exSlice.length).toBeLessThanOrEqual(2);
        exSlice.forEach((_, idx) => {
          expect(eb.cues.some((c) => c.focusIndex === idx && c.pauseKind === 'repeat')).toBe(true);
        });
      }
    }

    const kanjiSlides = slides.filter((s) => s.kind === 'kanji_board');
    for (const ks of kanjiSlides) {
      if (ks.kind !== 'kanji_board') continue;
      expect(ks.cards.length).toBeLessThanOrEqual(4);
      ks.cards.forEach((_, idx) => {
        expect(ks.cues.some((c) => c.focusIndex === idx && c.pauseKind === 'repeat')).toBe(true);
      });
    }

    const contrastSlides = slides.filter((s) => s.kind === 'contrast_board');
    for (const cs of contrastSlides) {
      if (cs.kind !== 'contrast_board') continue;
      expect(cs.rows.length).toBeLessThanOrEqual(3);
      cs.rows.forEach((_, idx) => {
        expect(cs.cues.some((c) => c.focusIndex === idx && c.pauseKind === 'repeat')).toBe(true);
      });
    }

    const summary = slides.find((s) => s.kind === 'summary_board');
    expect(summary).toBeDefined();
    if (summary && summary.kind === 'summary_board') {
      for (const g of summary.goldenSentences) {
        expect(summary.cues[0].jaOnlyText).toContain(g.ja);
      }
    }

    for (const slide of slides) {
      for (const c of slide.cues) {
        expect(/[词动义语译讲题课这们吗呢宾场]/u.test(c.jaOnlyText), `${slide.id}: ${c.jaOnlyText}`).toBe(
          false,
        );
      }
    }
  });
});
