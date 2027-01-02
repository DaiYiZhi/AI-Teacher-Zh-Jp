import { briefReason, japaneseReason, referenceSentence, type AnswerGuide } from './answer-guide';
import type { LectureDrill, LectureInflectionRow, LectureVocabCard } from './lecture-course';
import { isWordGap } from './lecture-recall';
import {
  buildInflectionSpeechLines,
  buildVocabCollocationSpeechLines,
  type SpokenLine,
} from './speech-text';

// Keep the transcript on the utterance, even when the synthesizer splits it into several chunks.
type JapaneseLine = SpokenLine & { lang: 'ja'; translation: string | null };
type ChineseLine = SpokenLine & { lang: 'zh' };
export type LectureLine = JapaneseLine | ChineseLine;

type Direction = {
  voiceRole?: SpokenLine['voiceRole'];
  focusIndex?: number;
  pauseKind?: 'none' | 'repeat' | 'think';
  repeatTargetJa?: string;
  revealAnswer?: boolean;
  blindLabel?: string;
};

export type LectureCue = Direction & {
  bilingual: LectureLine[];
  jaOnlyLines: JapaneseLine[];
  jaOnlyText: string;
};

export function ja(text: string, translation: string | null, pauseAfterMs?: number): JapaneseLine {
  return { lang: 'ja', text, translation, pauseAfterMs, noMerge: true };
}

export function zh(text: string, pauseAfterMs?: number): ChineseLine {
  return { lang: 'zh', text, pauseAfterMs };
}

export function cue(
  jaOnlyLines: JapaneseLine[],
  bilingual: LectureLine[],
  direction: Direction = {},
): LectureCue {
  return {
    ...direction,
    jaOnlyLines,
    jaOnlyText: jaOnlyLines.map((line) => line.text).join(''),
    bilingual,
  };
}

export function lecturePlayback(cue: LectureCue, japanese: boolean) {
  const lines = japanese ? cue.jaOnlyLines : cue.bilingual;
  const speech: SpokenLine[] = lines.map(
    ({ lang, text, noMerge, pauseAfterMs, rateScale, voiceRole }, segmentIndex) => ({
      lang,
      text,
      noMerge,
      pauseAfterMs,
      rateScale,
      segmentIndex,
      voiceRole: lang === 'ja' ? (voiceRole ?? cue.voiceRole) : undefined,
    }),
  );
  const captions = lines.map((line) => {
    if (cue.blindLabel) return { ja: '', zh: cue.blindLabel };
    return line.lang === 'ja'
      ? { ja: line.text, zh: line.translation ?? '' }
      : { ja: '', zh: line.text };
  });
  return { speech, captions };
}

// No Chinese speech may cross the manual player boundary in Japanese mode.
// Translations remain attached to their Japanese segments for the caption toggle.
export function referencePlayback(lines: LectureLine[], japanese: boolean) {
  return lecturePlayback(
    cue(
      lines.filter((line) => line.lang === 'ja'),
      lines,
    ),
    japanese,
  );
}

export function guideBreakdown(guide: AnswerGuide, japanese: boolean): LectureLine[] {
  const lines: LectureLine[] = [];
  function addPart(part: AnswerGuide['chunks'][number]) {
    lines.push(ja(part.ja, part.zh, 250));
    if (!japanese) lines.push(zh(part.zh));
    else if (part.noteJa) lines.push(ja(part.noteJa, part.zh));
  }
  guide.chunks.forEach(addPart);
  if (japanese) lines.push(ja(guide.pointJa, guide.pointZh));
  else lines.push(zh(guide.pointZh));
  if (guide.variation) addPart(guide.variation);
  return lines;
}

export function inflectionCue(row: LectureInflectionRow, focusIndex: number) {
  const names = ['原形', '礼貌形', 'て形', 'た形', 'ない形'].filter((_, index) =>
    [row.word, row.forms.polite, row.forms.te, row.forms.ta, row.forms.nai][index]?.trim(),
  );
  const forms = buildInflectionSpeechLines({ word: row.word, ...row.forms }).map(
    (line, i): JapaneseLine => ({
      ...line,
      lang: 'ja',
      translation: row.meaningZh + ' · ' + names[i],
    }),
  );
  return cue(forms, [zh(row.badgeZh + '，' + row.meaningZh + '。', 320), ...forms], {
    focusIndex,
    pauseKind: 'repeat',
  });
}

function wordClass(badge: string): JapaneseLine {
  const group = badge.includes('一段') ? '二' : badge.includes('五段') ? '一' : '';
  if (group) {
    const kind = /自[動动]/u.test(badge) ? '自' : /他[動动]/u.test(badge) ? '他' : '';
    return ja(group + 'グループの' + kind + '動詞です。', '这是' + group + '类' + kind + '动词。');
  }
  if (/サ变|カ变/u.test(badge)) return ja('三グループの動詞です。', '这是三类动词。');
  if (badge.includes('い形容词')) return ja('い形容詞です。', '这是い形容词。');
  if (badge.includes('な形容词'))
    return ja(
      'な形容詞です。名詞の前では「な」をつけます。',
      '这是な形容词。修饰名词时要加「な」。',
    );
  if (badge.includes('副词')) return ja('副詞です。', '这是副词。');
  if (badge.includes('名词')) return ja('名詞です。', '这是名词。');
  return ja('大切な表現です。', '这是一个重要的表达。');
}

export function vocabularyCue(v: LectureVocabCard, focusIndex: number) {
  const pair = buildVocabCollocationSpeechLines(v.word, v.collocation.ja, 320).map(
    (line, index): JapaneseLine => ({
      ...line,
      lang: 'ja',
      translation: index === 0 ? v.meaningZh : v.collocation.zh,
    }),
  );
  return cue(
    [
      ja(v.word + '。', v.meaningZh, 420),
      wordClass(v.posBadgeZh),
      ja('いっしょに読みましょう。', '一起读一遍。', 380),
      ...pair,
    ],
    [
      ...pair,
      zh(
        `${v.posBadgeZh}，意思是“${v.meaningZh}”${v.phoneticNotes[0] ? `，注意${v.phoneticNotes[0]}` : ''}。请跟读。`,
      ),
    ],
    { focusIndex, pauseKind: 'repeat' },
  );
}

// One decision and one example per question. Per-option notes are a written
// reference; they are never appended to the spoken lesson.
export function answerCue(
  drill: LectureDrill,
  guide: AnswerGuide | undefined = drill.answerGuide,
): LectureCue {
  const sentence = referenceSentence(drill);
  const index = drill.choices?.indexOf(drill.accept[0]) ?? -1;
  const chosen = drill.choiceNotes?.find((note) => note.choice === drill.accept[0]);
  const zhReason = guide?.pointZh || briefReason(drill, sentence) || chosen?.zh || '';
  const jaReason = japaneseReason(drill, guide);
  const jp: JapaneseLine[] = [];
  const bilingual: LectureLine[] = [];
  if (index >= 0) {
    jp.push(ja('正解は' + (index + 1) + '番です。', '选第 ' + (index + 1) + ' 项。'));
    bilingual.push(zh('选第 ' + (index + 1) + ' 项。'));
  }
  if (sentence) {
    const line = ja(
      sentence.length === 1 ? '「' + sentence + '」です。' : sentence,
      guide?.translation || drill.live?.translation || zhReason || drill.explanation,
      300,
    );
    jp.push(line);
    bilingual.push(line);
  }
  if (zhReason && zhReason !== sentence) bilingual.push(zh(zhReason));
  if (jaReason && jaReason !== sentence && !(sentence.length > 4 && jaReason.includes(sentence)))
    jp.push(ja(jaReason, zhReason || drill.explanation));
  if (!jp.length) jp.push(ja('黒板の答えを確認しましょう。', '请核对板书上的答案。'));
  if (!bilingual.length) bilingual.push(zh(drill.explanation));
  const shouldRepeat = !drill.listening && Boolean(sentence) && /[ぁ-ゖァ-ヶ]/u.test(sentence);
  return cue(jp, bilingual, {
    revealAnswer: true,
    ...(shouldRepeat ? { pauseKind: 'repeat', repeatTargetJa: sentence } : {}),
  });
}

export function quizCues(drill: LectureDrill, labelJa: string, labelZh: string): LectureCue[] {
  return [questionCue(drill, labelJa, labelZh), answerCue(drill)];
}
function questionCue(drill: LectureDrill, labelJa: string, labelZh: string): LectureCue {
  if (isWordGap(drill)) {
    const clue = drill.wordClue ? [ja(drill.wordClue.ja, drill.wordClue.zh)] : [];
    return cue(
      [...clue, ja('かっこに入る言葉を答えてください。', '请说出空格里的词。')],
      [...clue, zh(drill.prompt.zh)],
      { pauseKind: 'think', revealAnswer: false },
    );
  }
  const question = [ja(labelJa + 'です。', labelZh + '。')];
  if (drill.audioOnly) {
    const line = ja(drill.audioOnly, null);
    return cue([line], [line], {
      blindLabel: '听原声 · 先作答，再看文字',
      pauseKind: 'think',
      revealAnswer: false,
    });
  }
  if (
    drill.open ||
    drill.listening ||
    !drill.prompt.ja ||
    drill.round === 'words' ||
    drill.ai ||
    drill.round === 'exit' ||
    drill.round === 'retry' ||
    (drill.choices && !drill.japaneseChoices && drill.category === 'connection')
  ) {
    const task = drill.partner
      ? ja(drill.partner.ja, drill.partner.zh)
      : drill.instructionJa
        ? ja(drill.instructionJa, drill.prompt.zh)
        : drill.open
          ? ja('自分の言葉で話してください。', '请用自己的话表达。')
          : drill.choices
            ? ja('質問を読んで、答えを選んでください。', '读题，选出答案。')
            : ja('答えを書いてください。', '请写出答案。');
    return cue([task], drill.partner ? [task] : [zh(drill.prompt.zh)], {
      pauseKind: 'think',
      revealAnswer: false,
      voiceRole: drill.partner ? 'B' : undefined,
    });
  }
  if (drill.category === 'kana') {
    question.push(
      ja(
        '黒板の漢字を見てください。正しい読み方は何ですか。',
        '请看黑板上的汉字。正确读音是什么？',
      ),
      ja('声に出して答えてみましょう。', '试着大声说出答案。'),
    );
  } else if (drill.category === 'inflection') {
    const form = drill.prompt.zh.match(/(?:ない|ます|て|た)形/u)?.[0] ?? '正しい形';
    question.push(
      ja(
        `「${drill.term}」の「${form}」は何ですか。考えてみましょう。`,
        `「${drill.term}」的${form === '正しい形' ? '正确形式' : form}是什么？想一想。`,
      ),
    );
  } else if (drill.category === 'scramble') {
    question.push(
      ja(
        '四つの言葉を並べて、星の場所に入る番号を選んでください。',
        '请排列四个词块，选出星号位置对应的序号。',
      ),
    );
  } else {
    const speaker = drill.prompt.ja.match(/^(.+?)の発言（盲听/u)?.[1];
    if (speaker) {
      question.push(
        ja(
          `${speaker}さんは何と言いましたか。正しい答えを選んでください。`,
          `${speaker}说了什么？请选择正确答案。`,
        ),
      );
    } else {
      const prompt = drill.prompt.ja.replace(/（[^）]+）/gu, (m) =>
        /^（\s*）$/u.test(m) ? m : '',
      );
      const hasBlank = /（\s*）|＿＿＿/u.test(prompt);
      // Translating a meaning question would disclose the answer. Quote the same prompt in both instructions.
      question.push(
        ja('黒板の文を見てください。', '请看黑板上的句子。'),
        hasBlank
          ? ja(
              '「' + prompt + '」の空欄に何が入りますか。',
              '「' + prompt + '」的空格里应该填什么？',
            )
          : ja('「' + prompt + '」はどういう意味ですか。', '「' + prompt + '」是什么意思？'),
        ja('考えてみましょう。', '想一想。'),
      );
    }
  }

  return cue(question, [zh(labelZh + '。' + drill.prompt.zh + '请看大屏思考一下。')], {
    pauseKind: 'think',
    revealAnswer: false,
  });
}
