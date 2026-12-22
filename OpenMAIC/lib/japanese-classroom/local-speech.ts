/** Both the personal classroom and the teacher's shared voices use /reference. */
export function localSpeechForm(
  text: string,
  lang: 'ja' | 'zh',
  voice: string,
  speed: number,
  options: { calmTone?: boolean; jaKanjiToKana?: boolean } = {},
) {
  const form = new FormData();
  form.set('referenceText', text);
  form.set('language', lang);
  if (voice) form.set('voice', voice);
  form.set('speed', String(speed));
  form.set('tone', options.calmTone === false ? 'natural' : 'calm');
  if (lang === 'ja') form.set('kanjiToKana', options.jaKanjiToKana === false ? '0' : '1');
  return form;
}
