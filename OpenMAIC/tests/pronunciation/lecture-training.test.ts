import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  buildLectureCourse,
  buildLectureSlides,
  buildStarScramble,
} from '@/lib/japanese-classroom/lecture-course';
import { partCount } from '@/lib/japanese-classroom/hour-lesson';
import {
  beginnerPeriods,
  orderedWords,
  period,
  question,
  repeatSeconds,
  periods,
  secondsForAnswer,
} from '@/lib/japanese-classroom/lecture-practice';
import {
  extraCount,
  addEnrichment,
  practiceStats,
  emptyLog,
  withRetries,
} from '@/lib/japanese-classroom/lecture-progress';
import type {
  WorkspaceUnitSummary,
  WorkspaceUnitFile,
} from '@/lib/japanese-classroom/workspace-bridge';
const read = (f: string) => JSON.parse(readFileSync('../curriculum/' + f, 'utf8'));
const catalog: WorkspaceUnitSummary[] = read('index.json').units.filter(
  (u: WorkspaceUnitSummary) => u.order > 0,
);
const station = buildLectureCourse(read('N4/N4-01.json'), 1, catalog);
const deck = buildLectureSlides(station);
describe('Japanese lecture classroom practice', () => {
  it('does not give away a homograph when the old card has no example or collocation', () => {
    const c = buildLectureCourse(read('N3/N3-51.json'), 2, catalog);
    const slide = buildLectureSlides(c).find(
      (s) => question(s)?.round === 'words' && question(s)?.term === '偶然' && !question(s)?.open,
    )!;
    const d = question(slide)!;
    expect(d.wordClue?.ja).toBeTruthy();
    expect(JSON.stringify([d.prompt, d.wordClue, d.hintZh, slide.cues[0]])).not.toMatch(
      /偶然|ぐうぜん/,
    );
    expect(d.accept).toEqual(['偶然', 'ぐうぜん']);
  });
  it('schedules distinct guided, delayed and independent practice across the catalog', () => {
    const issues: string[] = [],
      counts: number[] = [],
      loads: number[] = [];
    let points = 0;
    for (const u of catalog) {
      const unit: WorkspaceUnitFile = read(u.level + '/' + u.unit_id + '.json');
      for (let part = 1; part <= partCount(unit.counts); part++) {
        const key = u.unit_id + '-' + part;
        const c = buildLectureCourse(unit, part, catalog),
          slides = buildLectureSlides(c);
        const drills = slides.flatMap((s) => {
          const d = question(s);
          return d ? [d] : [];
        });
        const check = (v: boolean, m: string) => {
          if (!v) issues.push(key + ' ' + m);
        };
        counts.push(drills.length);
        loads.push(drills.reduce((n, d) => n + secondsForAnswer(d), 0));
        check(new Set(slides.map((s) => s.id)).size === slides.length, 'duplicate slide');
        check(new Set(drills.map((d) => d.id)).size === drills.length, 'duplicate question');
        check([...new Set(slides.map(period))].join(',') === '0,1,2,3,4,5,6', 'phase order');
        check(drills.filter((d) => d.round === 'speaking').length === 12, 'roleplay');
        check(drills.filter((d) => d.round === 'exit' && !d.open).length >= 4, 'independent quiz');
        check(c.dialogue.listeningChecks.length === 3, 'listening');
        check(
          drills.some((d) => d.round === 'diagnosis'),
          'recall',
        );
        const seen = new Set<string>();
        const recalls = drills.filter((d) => d.round === 'words' && !d.open);
        check(recalls.length === orderedWords(c).slice(0, 10).length, 'recall count');
        for (const d of recalls) {
          if (/^(?:(?:この|とても|それが|それを)\s*)?（　）$/u.test(d.prompt.ja))
            check(!!d.wordClue?.ja, 'unconstrained recall ' + d.id);
          check(
            !d.choices && !d.choiceNotes && d.prompt.ja.split('（　）').length === 2,
            'word gap ' + d.id,
          );
          check(
            d.accept.includes(d.term) &&
              d.accept.includes(d.reading!) &&
              secondsForAnswer(d) === 12,
            'word forms ' + d.id,
          );
        }
        for (const d of drills) {
          const id = JSON.stringify([d.prompt, d.accept[0], d.audioOnly, d.partner]);
          check(!seen.has(id), 'same exercise ' + d.id);
          seen.add(id);
          check(!!d.accept[0] && !!d.explanation, 'missing key ' + d.id);
          if (d.choices)
            check(
              d.choices.length > 1 &&
                d.choices.includes(d.accept[0]) &&
                new Set(d.choices).size === d.choices.length,
              'options ' + d.id,
            );
        }
        for (const g of c.grammar.points) {
          points++;
          check(new Set(g.examples.map((m) => m.ja)).size >= 2, 'examples ' + g.id);
          const qs = drills.filter((d) => d.itemId === g.id);
          for (const phase of ['guided', 'mixed', 'exit'])
            check(
              qs.some((d) => d.round === phase),
              g.id + ' ' + phase,
            );
          check(qs.filter((d) => d.round === 'guided').length >= 3, 'insufficient drills ' + g.id);
        }
        for (const w of orderedWords(c).slice(0, 10)) {
          for (const phase of ['words', 'mixed'])
            check(
              drills.some((d) => d.itemId === w.id && d.round === phase),
              'word ' + w.id,
            );
        }
      }
    }
    console.info({
      lessons: counts.length,
      points,
      min: Math.min(...counts),
      median: counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)],
      max: Math.max(...counts),
      plannedStudentSeconds: loads.sort((a, b) => a - b)[Math.floor(loads.length / 2)],
    });
    expect(issues.slice(0, 30)).toEqual([]);
    expect(counts.length).toBeGreaterThanOrEqual(520);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(45);
    expect(periods.reduce((sum, p) => sum + p[1], 0)).toBe(60);
    expect(beginnerPeriods.reduce((sum, p) => sum + p[1], 0)).toBe(90);
  }, 40000);
  it('does not confuse visiting pages, disclosing answers, or confirming a group with personal performance', () => {
    const log = emptyLog();
    for (const s of deck) {
      log.seen[s.id] = true;
      const q = question(s);
      if (q) log.answers[q.id] = { answer: '', mark: 'group' };
    }
    expect(practiceStats(deck, log)).toMatchObject({
      watched: true,
      answered: 0,
      practiced: false,
      mastered: false,
    });
    for (const s of deck) {
      const q = question(s);
      if (q) log.answers[q.id] = { answer: q.accept[0], mark: q.open ? 'self' : 'correct' };
    }
    expect(practiceStats(deck, log)).toMatchObject({ practiced: true, mastered: true });
    const test = deck.map(question).find((d) => d?.round === 'exit' && !d.open)!;
    log.answers[test.id].mark = 'wrong';
    expect(practiceStats(deck, log).mastered).toBe(false);
  });
  it('schedules a later new attempt without a retry loop', () => {
    const l = emptyLog();
    const i = deck.findIndex((s) => question(s)?.round === 'words');
    const d = question(deck[i])!;
    l.answers[d.id] = { mark: 'wrong', answer: '?' };
    const expanded = withRetries(station, deck, l.answers);
    const j = expanded.findIndex((s) => question(s)?.round === 'retry');
    expect(expanded.slice(i + 1, j).filter((s) => question(s))).toHaveLength(3);
    const next = question(expanded[j])!;
    expect(next.itemId).toBe(d.itemId);
    expect(next.prompt).not.toEqual(d.prompt);
    l.answers[next.id] = { mark: 'wrong', answer: '?' };
    expect(withRetries(station, deck, l.answers)).toHaveLength(deck.length + 1);
  });
  it('extends early practice only after real participation and does not require bonuses for credit', () => {
    const log = emptyLog();
    const last = deck.findIndex((s) => period(s) === 3) - 1;
    expect(extraCount(deck, last, log, false)).toBe(0);
    for (const slide of deck) {
      const q = question(slide);
      if (q) log.answers[q.id] = { mark: q.open ? 'self' : 'correct', answer: q.accept[0] };
    }
    const n = extraCount(deck, last, log, false);
    expect(n).toBe(3);
    const plus = addEnrichment(station, deck, { 2: n });
    expect(plus.length).toBe(deck.length + 3);
    expect(question(plus[last + 1])?.bonus).toBe(true);
    expect(practiceStats(plus, log)).toMatchObject({ mastered: true, bonusCount: 3, bonusDone: 0 });
    expect(practiceStats(plus, log).count).toBe(practiceStats(deck, log).count);
    log.seconds[2] = 25 * 60;
    expect(extraCount(deck, last, log, false, station.level)).toBe(0);
  });
  it('offers an independent second check even for a point missed earlier and retains the first score', () => {
    const log = emptyLog();
    const exam = deck.map(question).find((d) => d?.round === 'exit' && !d.open)!;
    for (const slide of deck) {
      const q = question(slide);
      if (q) log.answers[q.id] = { mark: q.open ? 'self' : 'correct', answer: q.accept[0] };
    }
    const early = deck
      .map(question)
      .find((d) => d?.itemId === exam.itemId && d.round === 'guided')!;
    log.answers[early.id].mark = 'wrong';
    log.answers[exam.id].mark = 'wrong';
    const next = withRetries(station, deck, log.answers);
    expect(next.length).toBe(deck.length + 2);
    expect(practiceStats(next, log).mastered).toBe(false);
    for (const slide of next) {
      const d = question(slide);
      if (d?.round === 'retry') log.answers[d.id] = { mark: 'correct', answer: d.accept[0] };
    }
    expect(practiceStats(next, log)).toMatchObject({
      passed: 3,
      exit: 4,
      recovered: 1,
      mastered: true,
    });
  });
  it('keeps phrase boundaries and grants a long sentence more time than a word', () => {
    const d = buildStarScramble(
      'x',
      'x',
      'x',
      'すみません、今日電車が遅れたんです。',
      '晚点',
      '接续',
      4,
    );
    expect(d?.starMeta?.orderedChunks[0]).toBe('すみません、');
    expect(
      buildStarScramble('x', 'x', 'x', 'その本をかばんに入れますね。', '收书', '接续', 4),
    ).toBeNull();
    expect(repeatSeconds(station.dialogue.lines[2].ja, 1)).toBeGreaterThan(repeatSeconds('駅', 1));
  });
});
