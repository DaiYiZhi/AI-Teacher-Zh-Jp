'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { readingSource, readingWords, type ReadingToken } from '@/lib/japanese-classroom/reading';
import { classroomPath } from '@/lib/classroom-path';

type Aid = 'ruby' | 'romaji' | 'spacing';
const ALL_AIDS: Aid[] = ['ruby', 'romaji', 'spacing'];
const labels: Record<Aid, string> = { ruby: '假名', romaji: '罗马音', spacing: '分词' };
const titles: Record<Aid, string> = {
  ruby: '在日文汉字上方显示平假名注音（振假名）',
  romaji: '在日语词句下方显示罗马音标（Romaji）',
  spacing: '按日语词块自动拉开分词间距',
};
const GLOBAL_READING_KEY = 'jp-reading-prefs-v3';
type Settings = Record<Aid, boolean>;
const Reading = createContext<{ settings: Settings; available: Aid[]; toggle: (key: Aid) => void }>(
  {
    settings: { ruby: true, romaji: true, spacing: true },
    available: ALL_AIDS,
    toggle: () => {},
  },
);

function defaultSettingsForLevel(level: string): Settings {
  const norm = (level || '').toUpperCase();
  const isAdvanced = norm === 'N3' || norm === 'N2' || norm === 'N1';
  // Kanji furigana (`ruby`) is ON by default across all levels so Kanji always has Kana annotations;
  // Romaji (`romaji`) & word spacing (`spacing`) are ON by default for beginner stages (N5, N4, custom).
  return {
    ruby: true,
    romaji: !isAdvanced,
    spacing: !isAdvanced,
  };
}

function readStoredSettings(level: string): Settings {
  const defaults = defaultSettingsForLevel(level);
  try {
    const raw = localStorage.getItem(GLOBAL_READING_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    for (const key of ALL_AIDS) {
      if (typeof saved?.[key] === 'boolean') defaults[key] = saved[key];
    }
  } catch {
    /* Use level defaults when storage is unavailable (e.g. SSR). */
  }
  return defaults;
}

export function ReadingProvider({ level, children }: { level: string; children: ReactNode }) {
  const available: Aid[] = ALL_AIDS;
  const [settings, setSettings] = useState<Settings>(() => defaultSettingsForLevel(level));

  useEffect(() => {
    setSettings(readStoredSettings(level));
  }, [level]);

  function toggle(key: Aid) {
    setSettings((prev) => {
      const updated = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(GLOBAL_READING_KEY, JSON.stringify(updated));
      } catch {
        /* Session only. */
      }
      return updated;
    });
  }
  return <Reading.Provider value={{ settings, available, toggle }}>{children}</Reading.Provider>;
}

export function ReadingControls() {
  const { available, settings, toggle } = useContext(Reading);
  return (
    <div className="jp-reading-tools" role="group" aria-label="假名与罗马音标辅助开关">
      {available.map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={settings[key]}
          title={titles[key]}
          onClick={() => toggle(key)}
        >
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

export function JapaneseText({ text, kana, fragment=false }: { text: string; kana?: string;fragment?:boolean }) {
  const {
    settings: { ruby, romaji, spacing },
    available,
  } = useContext(Reading);
  const source = useMemo(() => readingSource(text), [text]);
  const enabled = (ruby || romaji || spacing) && /[\p{Script=Han}ぁ-ゖァ-ヶ]/u.test(source.text);
  // When an explanation quotes a particle out of context, it loses the
  // preceding noun the tokenizer uses to distinguish へ (e) from へ (he).
  const particle=fragment&&/^(?:へ(?:の|と|は|も)?|は|では|には|とは|からは|までは)$/u.test(source.text);
  const [parsed, setParsed] = useState<{ source: string; tokens: ReadingToken[] }>();
  useEffect(() => {
    if (!enabled||particle) return;
    let active = true;
    void dictionary(source.text).then((tokens) => {
      if (active && tokens) setParsed({ source: source.text, tokens });
    });
    return () => {
      active = false;
    };
  }, [source, enabled,particle]);
  const words = useMemo(
    () =>
      enabled
        ? readingWords(source, kana, particle?Array.from(source.text,text=>({text,particle:true})):parsed?.source === source.text ? parsed.tokens : undefined)
        : [],
    [enabled, source, kana, parsed,particle],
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
