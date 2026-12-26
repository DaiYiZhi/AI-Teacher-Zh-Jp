import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  alignBilingualSegments,
  buildInflectionSpeechLines,
  convertJaKanjiToKana,
  DEFAULT_VOICE_PREFS,
  prebakeLectureAudio,
  runParallelSpeechQueue,
  speak,
  speechChunks,
} from '@/lib/japanese-classroom/voice';
import {
  clearActivePrebakeMemory,
  DEFAULT_PREBAKE_PREFS,
  setPrebakePlaybackEnabled,
} from '@/lib/japanese-classroom/tts-prebake';
import { buildLectureCourse } from '@/lib/japanese-classroom/lecture-course';
import { readFileSync } from 'node:fs';
import { isolatedSound, maxSpeechSeconds } from '@/lib/japanese-classroom/speech-text';
import { useTeacherDefaults } from '@/lib/teacher-defaults';

const signal = new AbortController().signal;
const cleaned = (text: string) => speechChunks([{ lang: 'ja', text }]).map((l) => l.text);
const played: number[] = [];
const startedAt: number[] = [];
class AudioFixture {
  currentTime = 0;
  state = 'running';
  async decodeAudioData(bytes: ArrayBuffer) {
    const duration = Number(new TextDecoder().decode(bytes));
    return { duration, length: 1, sampleRate: 24000 };
  }
  createBufferSource() {
    return {
      buffer: null as { duration: number } | null,
      onended: () => {},
      connect() {},
      disconnect() {},
      stop() {},
      start(when = 0) {
        startedAt.push(when);
        played.push(this.buffer!.duration);
        queueMicrotask(() => this.onended());
      },
    };
  }
}

afterEach(() => {
  useTeacherDefaults.setState({ services: {}, personal: {} });
  clearActivePrebakeMemory();
  setPrebakePlaybackEnabled(true);
  played.length = 0;
  startedAt.length = 0;
  vi.unstubAllGlobals();
});

describe('text sent to classroom voices', () => {
  it('resolves only the annotated word before splitting, even in a sentence or a mixed explanation', async () => {
    const original = 'わたしは東京（とうきょう）に行（い）きます。';
    expect(cleaned(original)).toEqual(['わたしはとうきょうにいきます。']);
    expect(await convertJaKanjiToKana(original)).toBe('わたしはとうきょうにいきます。');
    expect(cleaned('私（わたし）は{学生|がくせい}です。')).toEqual(['わたしはがくせいです。']);
    expect(cleaned('駅（えき）で[切符](きっぷ)を買う（かう）。')).toEqual(['えきできっぷをかう。']);
    expect(cleaned('先生：**<ruby>学校<rt>がっこう</rt></ruby>**（gakkō）です。🎧')).toEqual([
      'がっこうです。',
    ]);
    expect(cleaned('切手を二枚ください。 | きってをにまいください。 | 请给我两枚邮票。')).toEqual([
      'きってをにまいください。',
    ]);
    expect(speechChunks([{ lang: 'zh', text: '请跟读「私は学生（がくせい）です。」。' }])).toEqual([
      { lang: 'zh', text: '请跟读' },
      { lang: 'ja', text: '私はがくせいです。' },
    ]);
    expect(
      speechChunks([{ lang: 'zh', text: '把「会社員」换成「学生」。' }])
        .filter((c) => c.lang === 'ja')
        .map((c) => c.text),
    ).toEqual(['会社員', '学生']);
    expect(speechChunks([{ lang: 'zh', text: '学校（がっこう）是学校。' }])).toEqual([
      { lang: 'ja', text: 'がっこう' },
      { lang: 'zh', text: '是学校。' },
    ]);
  });
  it('does not split a quotation from its instruction or read a blank or dramatic filler aloud', () => {
    const quoted = '「機械（きかい）が動（うご）かないんです。」を繰り返してください。';
    expect(alignBilingualSegments(quoted, '请跟读这句话。')).toHaveLength(1);
    const marked = '**「機械（きかい）が動（うご）かないんです。」**';
    const instruction = 'を繰り返してください。';
    const separate = [
      { ja: marked, zh: '机器不动。' },
      { ja: instruction, zh: '请跟读。' },
    ];
    for (const explicit of [undefined, separate]) {
      const rows = alignBilingualSegments(marked + instruction, '机器不动。请跟读。', explicit);
      expect(rows).toHaveLength(1);
      expect(cleaned(rows[0].ja)).toEqual(['きかいがうごかないんですを繰り返してください。']);
    }
    expect(separate[0].ja).toBe(marked);
    expect(cleaned(quoted)).toEqual(['きかいがうごかないんですを繰り返してください。']);
    expect(cleaned('わたしは（　）です。')).toEqual(['わたしは、です。']);
    expect(cleaned('…🎤（笑）！！')).toEqual([]);
    expect(cleaned('「会社員……」から、もう一度。')).toEqual(['会社員、から、もう一度。']);
    expect(cleaned('すごーーーーい！！')).toEqual(['すごーい。']);
    expect(cleaned('コーヒーを飲みます。')).toEqual(['コーヒーを飲みます。']);
    expect(cleaned('あ'.repeat(2) + 'い')).toEqual(['ああい']);
    expect(speechChunks([{ lang: 'zh', text: '注意促音「っ」和长音「ー」，停一拍。' }])).toEqual([
      { lang: 'zh', text: '注意促音和长音，停一拍。' },
    ]);
  });
  it('keeps segment numbers and original captions separate from synthesis', () => {
    const input = {
      lang: 'ja' as const,
      text: '**「学校（がっこう）」**に行きます。',
      segmentIndex: 3,
    };
    expect(speechChunks([input])).toEqual([
      { lang: 'ja', text: 'がっこうに行きます。', segmentIndex: 3 },
    ]);
    expect(input.text).toContain('学校（がっこう）');
  });
});

describe('short sound and abnormal audio handling', () => {
  it('does not mistake a sentence, a price or a real long vowel for an isolated mora', () => {
    expect(isolatedSound({ text: 'で。', lang: 'ja' })).toBe(true);
    expect(isolatedSound({ text: 'を', lang: 'ja' })).toBe(true);
    expect(isolatedSound({ text: 'がっこう', lang: 'ja' })).toBe(false);
    expect(isolatedSound({ text: 'コーヒー', lang: 'ja' })).toBe(false);
    expect(isolatedSound({ text: '￥500', lang: 'ja' })).toBe(false);
    expect(maxSpeechSeconds({ text: 'を', lang: 'ja' })).toBeLessThan(2.67);
    expect(maxSpeechSeconds({ text: 'わたしはがくせいです。', lang: 'ja' })).toBeGreaterThan(3);
  });
  it('keeps Qwen shared for regular sentences and sends only isolated sounds to local Kokoro', async () => {
    vi.stubGlobal('window', {
      AudioContext: AudioFixture,
      location: { pathname: '/ai/teacher/japanese' },
    });
    useTeacherDefaults.setState({
      services: { tts: { provider: 'qwen-tts', model: 'qwen3-tts-flash', revision: 'test' } },
    });
    const calls: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (init.body instanceof FormData) {
          calls.push([
            url,
            init.body.get('referenceText'),
            init.body.get('language'),
            init.body.get('voice'),
          ]);
          return new Response('0.36');
        }
        const body = JSON.parse(String(init.body));
        calls.push([url, body.text, body.teacherVoice]);
        return Response.json({ base64: btoa('1.2'), format: 'wav' });
      }),
    );
    await speak(
      [
        { lang: 'ja', text: 'を' },
        { lang: 'ja', text: '「学生（がくせい）です。」と言ってください。' },
      ],
      true,
      signal,
      { ...DEFAULT_VOICE_PREFS, jaKanjiToKana: false, parallelSynthesis: false },
    );
    expect(calls).toEqual([
      ['/ai/teacher/api/pronunciation/local/reference', 'を', 'ja', 'jf_alpha'],
      ['/ai/teacher/api/generate/tts', 'がくせいですと言ってください。', 'ja'],
    ]);
    expect(played).toEqual([0.36, 1.2]);
  });
  it('discards a stretched clip before scheduling playback and recovers only once', async () => {
    vi.stubGlobal('window', { AudioContext: AudioFixture });
    const recover = vi.fn(async () => new Blob(['0.4']));
    const chunks = [{ lang: 'ja' as const, text: 'で' }];
    const options = { initialParallel: 1, maxInflight: 1, recover };
    await runParallelSpeechQueue(chunks, async () => new Blob(['4.39']), options, signal);
    expect(played).toEqual([0.4]);
    expect(recover).toHaveBeenCalledTimes(1);
    recover.mockResolvedValueOnce(new Blob(['7']));
    await expect(
      runParallelSpeechQueue(chunks, async () => new Blob(['4.39']), options, signal),
    ).rejects.toThrow('过长');
    expect(recover).toHaveBeenCalledTimes(2);
    expect(played).toEqual([0.4]);
  });

  it('keeps vocabulary inflection forms unmerged and schedules physical silence pauses on Web Audio timeline', async () => {
    vi.stubGlobal('window', { AudioContext: AudioFixture });
    const lines = buildInflectionSpeechLines({
      word: '書く',
      polite: '書きます',
      te: '書いて',
      ta: '書いた',
      nai: '書かない',
    });
    const chunks = speechChunks(lines);
    // Even though each form is only 3-5 chars (< minMerge), noMerge keeps all 5 distinct
    expect(chunks.map((c) => c.text)).toEqual([
      '書く。',
      '書きます。',
      '書いて。',
      '書いた。',
      '書かない。',
    ]);
    expect(chunks.every((c) => c.noMerge && c.rateScale === 0.9)).toBe(true);

    await runParallelSpeechQueue(
      chunks,
      async () => new Blob(['0.5']),
      { initialParallel: 3, maxInflight: 3 },
      signal,
    );
    expect(startedAt).toHaveLength(5);
    // Gap after '書く。' (0.5s duration) must include >= 0.60s silence (startAt[1] - (startAt[0] + 0.5) >= 0.60)
    expect(startedAt[1] - (startedAt[0] + 0.5)).toBeCloseTo(0.62, 2);
    expect(startedAt[2] - (startedAt[1] + 0.5)).toBeCloseTo(0.54, 2);
    expect(startedAt[3] - (startedAt[2] + 0.5)).toBeCloseTo(0.54, 2);
    expect(startedAt[4] - (startedAt[3] + 0.5)).toBeCloseTo(0.54, 2);
  });

  it('pre-bakes fixed inflection & dialogue clips with high-quality TTS, hands VRAM back to fast TTS, and serves pre-baked clips in 0ms during live speech', async () => {
    vi.stubGlobal('window', {
      AudioContext: AudioFixture,
      location: { pathname: '/japanese/lecture' },
    });
    const catalogJson = JSON.parse(readFileSync('../curriculum/index.json', 'utf8'));
    const unitJson = JSON.parse(readFileSync('../curriculum/N5/N5-04.json', 'utf8'));
    const course = buildLectureCourse(unitJson, 1, catalogJson.units);

    const synthCalls: { voice: string; lang: string; text: string }[] = [];
    const warmPayloads: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/japanese-classroom/voices') && init?.method === 'POST') {
          warmPayloads.push(JSON.parse(String(init.body)));
          return Response.json({ ok: true, status: 'warming' });
        }
        if (init?.body instanceof FormData) {
          const voice = String(init.body.get('voice') || '');
          const lang = String(init.body.get('language') || '');
          const text = String(init.body.get('referenceText') || '');
          synthCalls.push({ voice, lang, text });
          // Encode distinct duration (0.77s for HQ S2-Pro pre-baked clips, 0.41s for fast live TTS)
          const dur = voice.startsWith('s2pro:') ? '0.77' : '0.41';
          return new Response(dur);
        }
        return Response.json({});
      }),
    );

    const liveFastPrefs = {
      ...DEFAULT_VOICE_PREFS,
      engine: 'local' as const,
      teachingMode: 'bilingual' as const,
      zhVoice: 'f5:zh_female',
      jaVoice: 'jf_alpha',
      parallelSynthesis: false,
    };

    const bakeDone = await prebakeLectureAudio({
      course,
      prebakePrefs: {
        ...DEFAULT_PREBAKE_PREFS,
        engine: 'local',
        jaVoice: 's2pro:q5_k_m:zh_female',
        stages: {
          inflections: true,
          vocab: false,
          grammar: false,
          dialogue: true,
        },
        autoHandoffToFastLive: true,
      },
      liveVoicePrefs: liveFastPrefs,
      localAvailable: true,
      signal,
    });

    expect(bakeDone.phase).toBe('done');
    expect(bakeDone.synthesizedCount).toBeGreaterThan(15);
    // Role A & inflections baked with s2pro:q5_k_m:zh_female, Role B dialogue baked with s2pro:q5_k_m:zh_male
    expect(synthCalls.some((c) => c.voice === 's2pro:q5_k_m:zh_female')).toBe(true);
    expect(synthCalls.some((c) => c.voice === 's2pro:q5_k_m:zh_male')).toBe(true);
    // Heavy S2-Pro VRAM automatically released & fast live voices warmed at the end of pre-bake
    expect(warmPayloads).toEqual([
      {
        zhVoice: 'f5:zh_female',
        jaVoice: 'jf_alpha',
        releaseHeavy: true,
      },
    ]);

    // Now simulate live classroom lecture playback: Mandarin explanation + 5 inflection forms
    synthCalls.length = 0;
    played.length = 0;
    const firstRow = course.warmup.inflectionTable[0];
    await speak(
      [
        { lang: 'zh', text: '一类动词，拉，拽：', pauseAfterMs: 320 },
        ...buildInflectionSpeechLines({
          word: firstRow.word,
          polite: firstRow.forms.polite,
          te: firstRow.forms.te,
          ta: firstRow.forms.ta,
          nai: firstRow.forms.nai,
        }),
      ],
      true,
      signal,
      liveFastPrefs,
    );

    // ONLY the dynamic Mandarin explanation hit live fast TTS (`f5:zh_female`);
    // all 5 fixed Japanese inflection forms hit the pre-baked S2-Pro cache with 0 live JA requests!
    expect(synthCalls).toEqual([
      { voice: 'f5:zh_female', lang: 'zh', text: '一类动词，拉，拽' },
    ]);
    expect(played).toEqual([0.41, 0.77, 0.77, 0.77, 0.77, 0.77]);
  });
});
