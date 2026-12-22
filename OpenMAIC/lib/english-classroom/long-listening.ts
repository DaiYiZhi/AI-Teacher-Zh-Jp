import type { Item, Level, Pack } from './course';
import type { Line, Theme } from './themes';
import { readingBank } from './reading-bank';
import { confusableGlossOptions, seededShuffle } from './confusables';
import {
  LISTENING_BANK,
  LISTENING_GENRE_LABELS,
  scenariosForBand,
  type ListeningScenario,
} from './listening-bank';

function clozeLine([text, word]: Line): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp('\\b' + escaped + '\\b', 'i'), '___');
}

function singleWordTarget(lines: Line[]): Line {
  return (
    lines.find(([, w]) => /^[A-Za-z0-9-]+$/.test(w.trim())) ?? [
      lines[0]![0],
      lines[0]![1].split(/\s+/)[0]!,
      lines[0]![2],
      lines[0]![3],
    ]
  );
}

function themeHash(id: string): number {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function scenarioToPack(s: ListeningScenario): Pack {
  return {
    task: `【${LISTENING_GENRE_LABELS[s.genre]} · ${s.title}】${s.task}`,
    source: s.source,
    items: s.items,
  };
}

/**
 * Selects 6 distinct handcrafted scenarios for a theme's 3 listening lessons (2 variants each)
 * from the multi-genre corpus, ensuring:
 * - Zero audio overlap between `detail`, `speakers`, and `notes` within any module;
 * - Diverse genres across consecutive modules (reception, transport, clinic, restaurant, radio,
 *   tech support, housing, guided tour, job interview, seminar debate, podcast, academic lecture).
 */
function pickModuleScenarios(level: Level, themeId: string): {
  detail: [ListeningScenario, ListeningScenario];
  speakers: [ListeningScenario, ListeningScenario];
  notes: [ListeningScenario, ListeningScenario];
} {
  const bandPool = scenariosForBand(level);
  const h = themeHash(themeId);

  const transactional = bandPool.filter((s) =>
    ['reception', 'transport', 'clinic', 'cafe_dining', 'tech_support', 'housing'].includes(s.genre),
  );
  const conversational = bandPool.filter((s) =>
    ['seminar_debate', 'podcast_interview', 'job_interview', 'cafe_dining', 'housing', 'clinic'].includes(s.genre),
  );
  const monologues = bandPool.filter((s) =>
    ['guided_tour', 'radio_broadcast', 'academic_lecture', 'transport', 'podcast_interview'].includes(s.genre),
  );

  const used = new Set<string>();
  const draw = (preferred: ListeningScenario[], salt: number): ListeningScenario => {
    const ordered = [
      ...preferred.slice((h + salt) % Math.max(1, preferred.length)),
      ...preferred.slice(0, (h + salt) % Math.max(1, preferred.length)),
      ...bandPool,
      ...LISTENING_BANK,
    ];
    for (const cand of ordered) {
      if (!used.has(cand.id)) {
        used.add(cand.id);
        return cand;
      }
    }
    return bandPool[salt % bandPool.length]!;
  };

  return {
    detail: [draw(transactional, 0), draw(transactional, 3)],
    speakers: [draw(conversational, 1), draw(conversational, 4)],
    notes: [draw(monologues, 2), draw(monologues, 5)],
  };
}

/**
 * Builds a theme-anchored micro-listening variant (used as an additional distinct scenario
 * when a lesson wants direct theme vocabulary alongside the multi-genre listening bank).
 */
function buildThemeBriefingPack(
  level: Level,
  theme: Theme,
  style: 'qa' | 'briefing',
): Pack {
  const [id, title, question, rule, lines] = theme;
  const extra = readingBank[id] ?? lines;
  const [a, b, c, d] = lines as [Line, Line, Line, Line];
  const [e, f] = (extra.length >= 2 ? extra : lines) as [Line, Line];
  const g1 = singleWordTarget([a, e]);
  const g2 = singleWordTarget([b, f].filter((l) => l[1].toLowerCase() !== g1[1].toLowerCase()));
  const seed = `${id}-theme-${style}`;

  const source =
    style === 'qa'
      ? [
          `A: ${question}`,
          `B: Let me share what we actually found on this. First, ${a[0]}`,
          `A: Does everyone experience it the same way?`,
          `B: Not necessarily—look at the second detail: ${b[0]} Also, ${e[0]}`,
          `A: So what should someone keep in mind before deciding?`,
          `B: Remember two practical points: ${c[0]} And finally, ${d[0]}`,
        ].join('\n')
      : [
          `Here is a short audio summary on "${title}".`,
          `Start with the core observation: ${c[0]} ${d[0]}`,
          `Next, compare a closely related detail from everyday practice: ${e[0]} ${f[0]}`,
          `Before finishing, check how the two main points connect: ${a[0]} ${b[0]}`,
        ].join(' ');

  const mc = (
    prompt: string,
    ans: string,
    dists: [string, string, string],
    why: string,
    k: string,
    notes?: Record<string, string>,
  ): Item => ({
    kind: 'choice',
    prompt,
    answer: ans,
    choices: seededShuffle([ans, ...dists], seed + k),
    why,
    ...(notes ? { distractorNotes: notes } : {}),
  });

  const unmentioned =
    extra.find((l) => !source.toLowerCase().includes(l[0].toLowerCase())) ?? d;

  const firstTarget = style === 'qa' ? a : c;
  const secondTarget = style === 'qa' ? e : f;
  const closingTarget = style === 'qa' ? d : b;
  const firstCue = style === 'qa' ? 'B 回答时先提出的【第一条】观察是什么？' : '这段口播摘要【开头】先给出的核心信息是什么？';
  const secondCue = style === 'qa' ? '对话中接着补充的【附加细节】是哪一项？' : '摘要中紧接着用来对照补充的【日常细节】是什么？';

  return {
    task: `【主题精听 · ${title}】听一段围绕本单元核心语境编排的连贯录音，完成先后顺序辨析、词义推断与笔记填空共 5 题。`,
    source,
    items: [
      mc(
        firstCue,
        firstTarget[3],
        [secondTarget[3], closingTarget[3], unmentioned[3]],
        `定位录音开头：${firstTarget[0]}（${firstTarget[3]}）。其余选项分别出现在后半段补充/结尾处，或未收录在本段录音中（顺序错位陷阱）。`,
        '-1',
        {
          [secondTarget[3]]: '先后顺序错位陷阱：这是录音中段才补充的细节，并非开头先说的要点。',
          [closingTarget[3]]: '先后顺序错位陷阱：这是录音结尾提醒的内容，不在开头部分。',
          [unmentioned[3]]: '同主题未提及陷阱：虽属本主题内容，但本段录音并没有念到这句。',
        },
      ),
      {
        kind: 'gap',
        prompt: `Note Completion (ONE WORD from the audio):\n${clozeLine(g1)}`,
        answer: g1[1],
        why: `${g1[0]}（${g1[3]}）`,
      },
      mc(
        `结合录音上下文，“${b[1]}”在这里表示什么含义？`,
        b[2],
        confusableGlossOptions(b, level, seed + '-g'),
        `${b[0]}\n${b[3]} 这里的 ${b[1]} 表示“${b[2]}”。${rule}`,
        '-3',
      ),
      {
        kind: 'gap',
        prompt: `Note Completion (ONE WORD from the audio):\n${clozeLine(g2)}`,
        answer: g2[1],
        why: `${g2[0]}（${g2[3]}）`,
      },
      mc(
        secondCue,
        secondTarget[3],
        [firstTarget[3], closingTarget[3], unmentioned[3]],
        `定位录音中段：${secondTarget[0]}（${secondTarget[3]}）。做长听力题时注意听清 First / Also / Next / Before finishing 等路标词来区分信息层级。`,
        '-5',
        {
          [firstTarget[3]]: '先后顺序错位陷阱：这条信息位于录音开头，不是中段补充细节。',
          [closingTarget[3]]: '先后顺序错位陷阱：这条信息位于录音收尾总结阶段。',
          [unmentioned[3]]: '同主题未提及陷阱：录音中未提及该句内容。',
        },
      ),
    ],
  };
}

export function buildLongDetailPacks(level: Level, theme: Theme): Pack[] {
  const picked = pickModuleScenarios(level, theme[0]).detail;
  return [scenarioToPack(picked[0]), scenarioToPack(picked[1])];
}

export function buildLongSpeakersPacks(level: Level, theme: Theme): Pack[] {
  const picked = pickModuleScenarios(level, theme[0]).speakers;
  return [scenarioToPack(picked[0]), buildThemeBriefingPack(level, theme, 'qa')];
}

export function buildLongNotesPacks(level: Level, theme: Theme): Pack[] {
  const picked = pickModuleScenarios(level, theme[0]).notes;
  return [scenarioToPack(picked[0]), buildThemeBriefingPack(level, theme, 'briefing')];
}
