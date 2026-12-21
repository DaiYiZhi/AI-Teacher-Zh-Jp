import { resolve } from 'node:path';
import { test, expect } from '../fixtures/base';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test('a curriculum guide, local scoring, live board and mic share the selected task', async ({
  page,
}) => {
  test.setTimeout(150000);
  const calls: { step: number; event: string; item: number }[] = [];
  const scored: string[] = [];
  const transcribed: string[] = [];
  const imports: string[] = [];
  const wav = Buffer.from(
    'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA',
    'base64',
  );
  await page.route('**/api/server-providers', (r) =>
    r.fulfill({
      json: {
        providers: {},
        tts: { 'lemonade-tts': {} },
        asr: {},
        pronunciation: { 'japanese-local': {} },
        pdf: {},
        image: {},
        video: {},
        webSearch: {},
      },
    }),
  );
  await page.route('**/api/japanese-classroom/voices', (r) =>
    r.fulfill({ json: { zhVoices: [], jaVoices: [] } }),
  );
  await page.route('**/api/japanese-classroom/ja-kana', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  await page.route('**/api/pronunciation/local/assess', async (r) => {
    scored.push(
      r
        .request()
        .postDataBuffer()
        ?.toString('utf8')
        .match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '',
    );
    await r.fulfill({
      json: {
        scores: { pronScore: scored.length === 1 ? 50 : 93, completenessScore: 100 },
        phoneComparison: { edits: [] },
        recognizedText: scored.at(-1),
      },
    });
  });
  await page.route('**/api/transcription', (r) => {
    transcribed.push('chat');
    return r.fulfill({ json: { text: 'もう一度お願いします。' } });
  });
  await page.route(/\/api\/japanese-classroom\/(plan|lesson)$/, (r) => {
    imports.push(r.request().url());
    return r.abort();
  });
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/api/japanese-classroom/turn', async (r) => {
    const { step, lesson, eventType, sessionContext } = r.request().postDataJSON();
    const item = sessionContext.pacing.item;
    calls.push({ step, event: eventType, item });
    if (step === 2) await held;
    const target =
      step === 2 ? '前の板書' : (lesson.sections[step].examples[item]?.ja ?? 'こんにちは');
    const mismatch = eventType === 'pronunciation_result' ? '間違った文' : target;
    const result = {
      ja: '「' + mismatch + '」を読んでください。',
      zh: '请跟读「' + mismatch + '」。',
      correction: '',
      responseMode: 'shadow',
      studentIntent: 'question',
      masterySignal: 'not_yet',
      segments: [{ ja: '古い字幕。', zh: '旧字幕。' }],
      focusCard: { kind: 'shadow', ja: '古いカード', exampleIndex: 0 },
    };
    await r.fulfill({ json: { result } }).catch(() => {});
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  const dialog = page.getByRole('dialog');
  const open = async (file: string, part: string) => {
    await button('选课 / SRS').click();
    await dialog.getByRole('button', { name: /导入课程/ }).click();
    await dialog.getByLabel('大纲文件').setInputFiles(resolve('..', 'curriculum', file));
    await expect(dialog.getByText(/已识别/)).toBeVisible();
    await dialog.getByLabel('第几课').selectOption(part);
    await dialog.getByRole('button', { name: /直接开课/ }).click();
    await expect(dialog).toHaveCount(0);
  };
  await page.goto('/japanese', { waitUntil: 'domcontentloaded' });
  await page.locator('.jp-call-lobby h1').waitFor();
  await open('N3/N3-01.json', '1');
  await expect(page.locator('.jp-call-lobby h1')).toContainText('N3-01');
  await open('N5/lesson-01-self-introduction.md', '2');
  await expect(page.locator('.jp-call-lobby h1')).toContainText('提问、话题与共同点');
  await open('N4/lesson-01-explaining-and-asking-help.md', '1');
  await expect(page.locator('.jp-call-lobby h1')).toContainText('解释处境与铺垫求助');
  expect(imports).toEqual([]);
  await button('跳过破冰，直接学词').click();
  const mic = page.locator('.jp-mic-hero');
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「初めて」');
  await button('语音开').click();
  await button('语音对话').click();
  await expect(mic).toHaveAttribute('aria-label', '开始语音对话');
  const record = async () => {
    const previous = calls.length;
    await mic.click();
    await expect(mic).toHaveAttribute('aria-label', '结束录音');
    await expect(mic).toBeEnabled();
    await page.waitForTimeout(450);
    await mic.click();
    await expect.poll(() => calls.length).toBeGreaterThan(previous);
    await expect(mic).toBeEnabled();
  };
  await record();
  expect(transcribed).toEqual(['chat']);
  await expect(button('语音对话')).toHaveAttribute('aria-pressed', 'true');
  await page
    .getByRole('group', { name: '麦克风模式' })
    .getByRole('button', { name: /^自动/ })
    .click();
  await button('语法').click();
  await expect.poll(() => calls.at(-1)?.step).toBe(2);
  await button('听读').click();
  release();
  const first = '機械が動かないんです。';
  const second = '道に迷ったんです。';
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「' + first + '」');
  await record();
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「' + first + '」');
  await record();
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「' + second + '」');
  expect(scored).toEqual([first, first]);
  expect(calls.filter((c) => c.event === 'pronunciation_result').map((c) => c.item)).toEqual([
    0, 1,
  ]);
  await expect(page.locator('.jp-call-stage')).not.toContainText(
    /旧字幕|古いカード|前の板書|間違った文/,
  );
  await button('实战').click();
  await expect(mic).toHaveAttribute('aria-label', '开始语音对话');
  await button('练习').click();
  const drill = page.locator('.jp-drill');
  await drill.locator('.jp-choices button').first().click();
  await button('下一题').click();
  await expect(drill).toContainText('第 2/');
  await expect(page.locator('.jp-call-stage')).toContainText('把「動きません」改成普通形');
  await button('听读').click();
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「' + second + '」');
  await page.reload();
  await page.locator('.jp-call-lobby h1').waitFor();
  await open('N4/N4-01.json', '1');
  await page.locator('.jp-call-start-btn').click();
  await expect(mic).toHaveAttribute('aria-label', '跟读评测「' + second + '」');
});
