import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  alignBilingualSegments,
  convertJaKanjiToKana,
  DEFAULT_VOICE_PREFS,
  runParallelSpeechQueue,
  speak,
  speechChunks,
} from '@/lib/japanese-classroom/voice';
import { isolatedSound, maxSpeechSeconds } from '@/lib/japanese-classroom/speech-text';
import { useTeacherDefaults } from '@/lib/teacher-defaults';

const signal = new AbortController().signal;
const cleaned = (text: string) => speechChunks([{ lang: 'ja', text }]).map((l) => l.text);
const played: number[] = [];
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
      start() {
        played.push(this.buffer!.duration);
        queueMicrotask(() => this.onended());
      },
    };
  }
}

afterEach(() => {
  useTeacherDefaults.setState({ services: {}, personal: {} });
  played.length = 0;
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
});
