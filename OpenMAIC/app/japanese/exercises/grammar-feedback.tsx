import {
  referenceSentence,
  briefReason,
  japaneseReason,
} from '@/lib/japanese-classroom/answer-guide';
import type { SpeechLine, TeachingMode } from '@/lib/japanese-classroom/voice';
import type { Exercise } from '@/lib/japanese-classroom/lesson';
import { orderedReasons, type ExampleContrast } from '@/lib/japanese-classroom/grammar-review';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import styles from './lecture.module.css';

export function ContrastExamples({
  pair,
  active,
  dark = false,
}: {
  pair: ExampleContrast;
  active?: number;
  dark?: boolean;
}) {
  return (
    <div className={styles.contrastExamples} data-dark={dark}>
      {[pair.left, pair.right].map((side, i) => {
        const [start, end] = side.ja.split(side.focus);
        return (
          <div key={i} data-focused={i === active} className={styles.comparisonLine}>
            <b>{i ? 'B' : 'A'}</b>
            <div>
              <p lang="ja">
                {start && <JapaneseText text={start} />}
                <mark>
                  <JapaneseText fragment text={side.focus} />
                </mark>
                {end && <JapaneseText text={end} />}
              </p>
              <span>{side.zh}</span>
            </div>
          </div>
        );
      })}
      <div className={styles.whyDifferent} data-focused={active === 2}>
        <strong>区别在哪里</strong>　{pair.differenceZh}
      </div>
    </div>
  );
}
export function AnnotatedExplanation({ text }: { text: string }) {
  return (
    <>
      {text.split(/(「[^」]+」)/gu).map((word, i) =>
        word.startsWith('「') && /[ぁ-んァ-ヶ一-龯]/u.test(word) ? (
          <span key={i}>
            「<JapaneseText fragment text={word.slice(1, -1)} />」
          </span>
        ) : (
          word
        ),
      )}
    </>
  );
}

export function ChoiceBreakdown({
  japanese = false,
  showTranslation = true,
  item,
  answer,
  focus,
  dark = false,
}: {
  japanese?: boolean;
  showTranslation?: boolean;
  item: Exercise;
  answer?: string;
  focus?: number;
  dark?: boolean;
}) {
  const rows = orderedReasons(item);
  if (!rows.length) return null;
  return (
    <details className={styles.moreChoices}>
      <summary>查看各选项的区别</summary>
      <ol className={styles.choiceNotes} aria-label="逐项讲评" data-dark={dark}>
        {rows.map((r) => (
          <li key={r.choice} data-correct={r.correct} data-focused={focus === r.index - 1}>
            <div>
              <b>
                {r.index}　
                {item.japaneseChoices ? <JapaneseText fragment text={r.choice} /> : r.choice}
              </b>
              <strong>{r.correct ? '符合题意' : '不适用'}</strong>
              {answer === r.choice && <small>你的选择</small>}
            </div>
            {japanese && (
              <p lang="ja">
                <JapaneseText text={r.ja} />
              </p>
            )}
            {(!japanese || showTranslation) && (
              <p className={japanese ? styles.guideTranslation : undefined}>
                <AnnotatedExplanation text={r.zh} />
              </p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export interface AnswerVoice {
  teachingMode: TeachingMode;
  showTranslation: boolean;
  active: string | null;
  play: (id: string, lines: SpeechLine[]) => void;
}
export function InlineAnswer({
  item,
  voice,
  tag,
}: {
  item: Exercise;
  voice: AnswerVoice;
  tag: string;
}) {
  const sentence = referenceSentence(item);
  const reason = briefReason(item, sentence);
  const japanese = voice.teachingMode === 'ja_only';
  const reasonJa = japaneseReason(item);
  const notes: SpeechLine[] = japanese
    ? reasonJa
      ? [{ lang: 'ja', text: reasonJa }]
      : []
    : reason
      ? [{ lang: 'zh', text: reason }]
      : [];
  const isJapanese =
    item.japaneseChoices ||
    item.testsReading ||
    (!item.choices && /[ぁ-ゖァ-ヶ]/u.test(item.accept[0]));
  const sample: SpeechLine[] = sentence ? [{ lang: 'ja', text: sentence, pauseAfterMs: 300 }] : [];
  return (
    <div className={styles.inlineSolution}>
      {(!sentence || item.accept.length > 1 || !item.accept.includes(sentence)) && (
        <div>
          {item.accept.map((a, i) => (
            <span key={a}>
              {i > 0 ? ' / ' : ''}
              {isJapanese ? <JapaneseText fragment text={a} /> : a}
            </span>
          ))}
        </div>
      )}
      {sentence && (
        <p lang="ja">
          <JapaneseText text={sentence} kana={item.testsReading ? item.accept[0] : undefined} />
        </p>
      )}
      {japanese && reasonJa && (
        <p lang="ja">
          <JapaneseText text={reasonJa} />
        </p>
      )}
      {reason && (!japanese || voice.showTranslation) && (
        <p className={japanese ? styles.guideTranslation : undefined}>
          <AnnotatedExplanation text={reason} />
        </p>
      )}
      <div className={styles.inlineAudio}>
        {sentence && (
          <button type="button" onClick={() => voice.play(tag, sample)}>
            {voice.active === tag ? '停止播放' : '听示范'}
          </button>
        )}
        {notes.length > 0 && (
          <button type="button" onClick={() => voice.play(tag + '-explain', [...sample, ...notes])}>
            {voice.active === tag + '-explain'
              ? '停止播放'
              : japanese
                ? '听日语讲解'
                : '听中文讲解'}
          </button>
        )}
      </div>
    </div>
  );
}
