import type { LectureDrill, LectureVocabCard } from './lecture-course';
import { checkAnswer } from './study';

export function isWordGap(d?: LectureDrill) {
  return d?.round === 'words' && d.itemKind === 'vocab' && !d.open;
}

const blank = '（　）';
export const recallInstruction = '请用刚学过的词填空，可以写汉字或假名。';
export const recallSeconds = 12;

export function wordForms(term: string, reading?: string) {
  return [...new Set([term, reading].filter((v): v is string => !!v))];
}

export function wordClueOK(text: string, term: string, reading?: string) {
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .replace(/\s/gu, '')
      .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
  return (
    !/選[ぶびべん]|選択|正解|番号|答えは|[①-⑤]/u.test(text) &&
    !wordForms(term, reading).some((w) => normalize(text).includes(normalize(w)))
  );
}

// Some older cards have only a dictionary headword or a frame like この＋noun.
// Ask for a word from the group the learner just heard. Never display a gloss
// which itself spells the answer (e.g. 偶然), or reveal a one-kana word.
function recallFromGroup(word: LectureVocabCard, group: LectureVocabCard[]) {
  const { reading } = word;
  const termLength = reading.length;
  const initial = reading[0];
  const unique =
    group.filter((w) => w.reading[0] === initial && w.reading.length === reading.length).length ===
    1;
  if (unique && termLength > 1 && initial !== word.word && /^[ぁ-ゖァ-ヶー]+$/u.test(reading)) {
    return {
      ja: `今のグループで、読み方が「${initial}」で始まる${termLength}文字の言葉です。`,
      zh: `回忆刚学的这组词，读音以「${initial}」开头，共 ${termLength} 个假名。`,
    };
  }
  const n = group.findIndex((w) => w.id === word.id) + 1;
  return {
    ja: `今のグループの${n}番目の言葉を思い出してください。`,
    zh: `请回忆本组第 ${n} 个词。`,
  };
}

// The task IDs also identify old prep slots. Rebuild the prompt at playback time so
// a cached choice set, translation or direction cannot disclose the missing word.
export function coreRecall(
  word: LectureVocabCard,
  id: string,
  sentences: string[],
  group: LectureVocabCard[],
  authored?: LectureDrill,
): LectureDrill {
  const { word: term, reading, meaningZh } = word;
  const ai =
    authored &&
    (authored.accept[0] === term || authored.accept.includes(term)) &&
    authored.prompt.ja.split(blank).length === 2 &&
    !authored.prompt.ja.includes(authored.accept[0])
      ? authored
      : undefined;
  // Do not turn a word inside a compound (e.g. 案内 in 案内所) into a different exercise.
  const context = [...sentences, word.collocation.ja].find((s) => {
    const [left, right, ...rest] = s.split(term);
    if (right === undefined || rest.length || s.trim() === term || s.includes(blank)) return false;
    return (
      !(/\p{Script=Han}$/u.test(left) && /^\p{Script=Han}/u.test(term)) &&
      !(/\p{Script=Han}$/u.test(term) && /^\p{Script=Han}/u.test(right))
    );
  });
  const stem = ai?.prompt.ja ?? context?.replace(term, blank) ?? blank;
  const mechanical = /^(?:(?:この|とても|それが|それを)\s*)?（　）$/u.test(stem);
  const clue =
    ai?.wordClue && wordClueOK(ai.wordClue.ja, term, reading)
      ? ai.wordClue
      : mechanical
        ? recallFromGroup(word, group)
        : undefined;
  const explanation =
    ai?.explanation ?? '「' + (context ?? term) + '」' + meaningZh + '。' + word.collocation.zh;
  return {
    id,
    itemId: word.id,
    itemKind: 'vocab',
    round: 'words',
    term,
    reading,
    meaningZh,
    category: 'connection',
    ai: ai?.ai,
    prompt: { ja: stem, zh: recallInstruction },
    accept:
      ai && ai.accept.length > 0
        ? [...new Set([...ai.accept, ...wordForms(term, reading)])].slice(0, 8)
        : wordForms(term, reading),
    wordClue: clue,
    hintZh: meaningZh.includes(term) ? word.posBadgeZh : meaningZh,
    expectedSeconds: recallSeconds,
    explanation,
    reasonJa: ai?.reasonJa,
  };
}

// Match complete replies, never substrings (e.g. a negation or a list of guesses).
export function matchesResponse(d: LectureDrill, answer: string, classroom = false) {
  const responses = classroom && !d.open ? [answer, ...answer.split(/[\n、,，;；。]+/u)] : [answer];
  if (!isWordGap(d)) return responses.some((s) => checkAnswer(d, s.trim()));
  const accept = d.accept.flatMap((form) => [
    form,
    form + 'です',
    d.prompt.ja.replace(blank, form),
  ]);
  return responses.some((s) => checkAnswer({ ...d, accept }, s.replace(/[「」『』]/gu, '')));
}
