import { test, expect } from '../fixtures/base';

// The audio graph must reject the long buffer before scheduling it. Keep the
// fixture silent, and use a defined length so the decoder sees a real WAV.
function silence(seconds: number) {
  const bytes = 16000 * seconds * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF');
  wav.writeUInt32LE(36 + bytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(bytes, 40);
  return wav;
}

test('the spoken lesson keeps quoted instructions together and replaces runaway audio before playback', async ({
  page,
}) => {
  test.setTimeout(90000);
  const texts: string[] = [];
  const scheduled: number[] = [];
  await page.exposeFunction('recordPlaybackDuration', (seconds: number) => scheduled.push(seconds));
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const recorder = window as Window & { recordPlaybackDuration: (seconds: number) => void };
      recorder.recordPlaybackDuration(this.buffer!.duration);
      start.apply(this, args);
    };
  });
  await page.route('**/api/server-providers', (route) =>
    route.fulfill({
      json: {
        providers: {},
        tts: {},
        asr: {},
        pronunciation: { 'japanese-local': {} },
        pdf: {},
        image: {},
        video: {},
        webSearch: {},
      },
    }),
  );
  await page.route('**/api/japanese-classroom/voices', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/japanese-classroom/ja-kana', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/japanese-classroom/turn', (r) =>
    r.fulfill({
      json: {
        result: {
          ja: '**「機械（きかい）が動（うご）かないんです。」**を繰り返してください。「で」',
          zh: '请跟读这句话。再听助词。',
          correction: '这行只显示',
          focusCard: { kind: 'warmup' },
        },
      },
    }),
  );
  let attempts = 0;
  await page.route('**/api/pronunciation/local/reference', (r) => {
    const text =
      r
        .request()
        .postDataBuffer()
        ?.toString('utf8')
        .match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '';
    texts.push(text);
    const duration = text === 'で' && attempts++ === 0 ? 5 : 0.4;
    return r.fulfill({ body: silence(duration), contentType: 'audio/wav' });
  });
  await page.goto('/japanese');
  await page.locator('.jp-call-lobby h1').waitFor();
  await page.locator('.jp-call-start-btn').click();
  await expect.poll(() => scheduled.length).toBe(2);
  expect(scheduled.every((seconds) => seconds < 0.5)).toBe(true);
  expect(texts.sort()).toEqual(
    ['きかいがうごかないんですを繰り返してください。', 'で', 'で'].sort(),
  );
  await expect(page.locator('.jp-sub-row-ja').first()).toContainText('機');
});
