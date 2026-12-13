'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { readingSource, readingWords, type ReadingToken } from '@/lib/japanese-classroom/reading';
import { classroomPath } from '@/lib/classroom-path';

type Aid = 'ruby' | 'romaji' | 'spacing';
const labels = { ruby: '注音', romaji: '罗马音', spacing: '分词' };
type Settings = Record<Aid, boolean>;
const Reading = createContext<{ settings: Settings; available: Aid[]; toggle: (key: Aid) => void }>(
  {
    settings: { ruby: false, romaji: false, spacing: false },
    available: [],
    toggle: () => {},
  },
);

export function ReadingProvider({ level, children }: { level: string; children: ReactNode }) {
  const beginner = level === 'N5' || level === 'N4';
  const available: Aid[] =
    level === 'N5' ? ['ruby', 'romaji', 'spacing'] : beginner ? ['ruby', 'spacing'] : ['spacing'];
  const storageKey = 'jp-reading-v1-' + level;
  const [settings, setSettings] = useState<Settings>(() => {
    const defaults = { ruby: beginner, romaji: level === 'N5', spacing: beginner };
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
      for (const key of available) if (typeof saved[key] === 'boolean') defaults[key] = saved[key];
    } catch {
      /* Use level defaults when storage is unavailable. */
    }
    return defaults;
  });
  function toggle(key: Aid) {
    const updated = { ...settings, [key]: !settings[key] };
    setSettings(updated);
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      /* Session only. */
    }
  }
  return <Reading.Provider value={{ settings, available, toggle }}>{children}</Reading.Provider>;
}

export function ReadingControls() {
  const { available, settings, toggle } = useContext(Reading);
  return (
    <div className="jp-reading-tools" role="group" aria-label="阅读辅助">
      {available.map((key) => (
        <button type="button" key={key} aria-pressed={settings[key]} onClick={() => toggle(key)}>
          {labels[key]}
        </button>
      ))}
    </div>
  );
}

const requests = new Map<string, Promise<ReadingToken[] | undefined>>();
function dictionary(text: string) {
  const cached = requests.get(text);
  if (cached) return cached;
  const pending = fetch(classroomPath('/api/japanese-classroom/ja-kana'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, tokens: true }),
    signal: AbortSignal.timeout(5000),
  })
    .then(async (response) => {
      if (!response.ok) return undefined;
      const { tokens } = await response.json();
      if (
        Array.isArray(tokens) &&
        tokens.length &&
        tokens.every((t) => typeof t?.text === 'string' && (!t.kana || typeof t.kana === 'string'))
      )
        return tokens as ReadingToken[];
      return undefined;
    })
    .catch(() => undefined);
  if (requests.size >= 300) requests.delete(requests.keys().next().value!);
  requests.set(text, pending);
  void pending.then((result) => {
    if (!result && requests.get(text) === pending) requests.delete(text);
  });
  return pending;
}

export function JapaneseText({ text, kana }: { text: string; kana?: string }) {
  const {
    settings: { ruby, romaji, spacing },
    available,
  } = useContext(Reading);
  const source = useMemo(() => readingSource(text), [text]);
  const enabled = (ruby || romaji || spacing) && /[\p{Script=Han}ぁ-ゖァ-ヶ]/u.test(source.text);
  const [parsed, setParsed] = useState<{ source: string; tokens: ReadingToken[] }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void dictionary(source.text).then((tokens) => {
      if (active && tokens) setParsed({ source: source.text, tokens });
    });
    return () => {
      active = false;
    };
  }, [source, enabled]);
  const words = useMemo(
    () =>
      enabled
        ? readingWords(source, kana, parsed?.source === source.text ? parsed.tokens : undefined)
        : [],
    [enabled, source, kana, parsed],
  );
  if (!enabled) return <>{available.includes('ruby') ? source.text : text}</>;
  return (
    <span lang="ja" className="jp-reading" aria-label={source.text}>
      {words.map(({ parts, romaji: latin, word }, i) => (
        <span
          className={
            'jp-reading-unit' + (spacing && word && words[i - 1]?.word ? ' is-separated' : '')
          }
          key={i}
        >
          <span className="jp-reading-base">
            {parts.map((part, j) =>
              ruby && part.ruby ? (
                <ruby key={j}>
                  {part.text}
                  <rt aria-hidden="true">{part.ruby}</rt>
                </ruby>
              ) : (
                part.text
              ),
            )}
          </span>
          {romaji && latin && (
            <span lang="ja-Latn" aria-hidden="true" className="jp-reading-latin">
              {latin}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}
