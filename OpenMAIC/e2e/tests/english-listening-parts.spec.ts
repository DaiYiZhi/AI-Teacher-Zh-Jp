import { test, expect } from '../fixtures/base';
import { createSettingsStorage, SETTINGS_KV_KEY } from '../fixtures/test-data/settings';

test('a long generalized listening test requests one whole recording and reuses its WAV', async ({
  page,
}) => {
  const paragraphs = [
    'Our guide will meet us at the north entrance of the museum. Please arrive early.',
    'Our guide will show us ' + Array(80).fill('a beautiful exhibit').join(', ') + '.',
    'The afternoon tour starts at two. Enjoy your visit!',
  ];
  const source = paragraphs.join('\n\n');
  const set = {
    topicTitle: '博物馆入场安排',
    genreLabel: '参观公告',
    difficultyNote: '注意集合地点和小组编号。',
    pack: {
      source,
      items: [{ kind: 'gap', prompt: 'Entrance: ___', answer: 'north', why: '听清集合的方位。' }],
    },
  };
  await page.addInitScript(
    (values) => {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    },
    {
      'english-study-v1:tab-v3': JSON.stringify('generalize'),
      'english-study-v1:tts': 'true',
      'english-study-v1:ai': 'false',
      'english-study-v1:generalize-v1:Academic': JSON.stringify({
        autoBooted: true,
        mode: 'listening',
        levelOverride: 'B2',
        entries: [{ ai: true, mode: 'listening', set }],
      }),
      [SETTINGS_KV_KEY + ':en']: createSettingsStorage({
        ttsProviderId: 'lemonade-tts',
        ttsVoice: 'af_heart',
        ttsSpeed: 1,
        asrProvidersConfig: {},
        ttsProvidersConfig: {
          'lemonade-tts': {
            enabled: true,
            isServerConfigured: true,
            baseUrl: 'http://localhost:1234',
          },
        },
      }),
    },
  );
  const requests: string[] = [];
  await page.route('**/api/generate/tts', (route) => {
    const { text } = route.request().postDataJSON();
    requests.push(text);
    if (requests.length === 1) return route.fulfill({ status: 504, json: { error: 'timeout' } });
    const wav = Buffer.from(
      'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA',
      'base64',
    );
    const audio = Buffer.concat([wav.subarray(0, 44), Buffer.alloc(32000)]);
    audio.writeUInt32LE(audio.length - 8, 4);
    audio.writeUInt32LE(audio.length - 44, 40);
    return route.fulfill({
      json: {
        format: 'wav',
        base64: audio.toString('base64'),
      },
    });
  });
  await page.goto('/english');
  const play = page.getByRole('button', { name: '播放听力', exact: true });
  await play.click();
  await expect(page.getByText(/语音合成超时/)).toBeVisible();
  expect(requests).toEqual([source]);
  await expect(page.getByText('整卷连续播放中')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '听力 WAV' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.wav$/);
  expect(requests).toEqual([source, source]);
  const count = requests.length;
  await play.click();
  await expect(page.getByText('整卷连续播放中')).toBeVisible();
  await expect(play).toBeVisible();
  expect(requests).toHaveLength(count);
});
