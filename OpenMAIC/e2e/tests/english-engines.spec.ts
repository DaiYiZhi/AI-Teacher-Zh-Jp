import { test, expect } from '../fixtures/base';

const wav = 'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA';
const catalog = {
  englishEngines: ['kokoro', 'f5', 'fish', 's2pro'],
  allKokoroVoices: ['bf_emma', 'bm_george', 'af_heart', 'am_michael'],
};

test('English admin selects and previews both local voices and preserves its external service', async ({
  page,
}) => {
  const cloud = {
    revision: 'existing',
    hasKey: true,
    config: {
      kind: 'tts',
      provider: 'qwen-tts',
      baseUrl: '',
      model: 'qwen3-tts-flash',
      enabled: true,
      voices: { en: 'Cherry', partner: 'Ethan', ja: 'Ono Anna', zh: 'Serena' },
    },
  };
  let saved = cloud;
  const previews: string[] = [];
  await page.route('**/api/teacher-admin', (r) =>
    r.fulfill({ json: { host: 'example.org', learners: [] } }),
  );
  await page.route('**/api/japanese-classroom/voices', (r) => r.fulfill({ json: catalog }));
  await page.route('**/api/teacher-admin/keys**', (r) => {
    const req = r.request();
    if (req.url().endsWith('language=ja')) return r.fulfill({ json: {} });
    if (req.method() !== 'GET') {
      const { config, preview, apiKey } = req.postDataJSON();
      expect(config.provider).toBe('english-local-tts');
      expect(config.model).toBe('s2pro');
      expect(config.voices).toEqual({ en: 'af_heart', partner: 'am_michael' });
      expect(apiKey).toBe('');
      if (req.method() === 'POST') {
        previews.push(preview);
        return r.fulfill({ json: { format: 'wav', base64: wav } });
      }
      saved = { revision: 'new', config, hasKey: false };
    }
    return r.fulfill({ json: { tts: saved, alternateTts: saved === cloud ? undefined : cloud } });
  });
  await page.goto('/teacher-admin#shared-tts');
  const panel = page.getByRole('region', { name: '语音合成 TTS' });
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  const select = (name: string) => panel.getByRole('combobox', { name, exact: true });
  await button('本机语音').click();
  await expect(select('本机英语引擎').locator('option')).toHaveCount(5);
  await select('本机英语引擎').selectOption('s2pro');
  await select('英语主声').selectOption('af_heart');
  await select('英语对话搭档').selectOption('am_michael');
  await button('试听英语主声').click();
  await button('试听英语对话搭档').click();
  await expect.poll(() => previews).toEqual(['en', 'partner']);
  await button('保存并共享').click();
  await expect(panel.getByText(/音色已保存/)).toBeVisible();
  await page.reload();
  await expect(select('本机英语引擎')).toHaveValue('s2pro');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button('TTS 服务商').click();
  await expect(select('英语主声')).toHaveValue('Cherry');
});

test('English classroom previews a local GPU voice, switches back to auto and persists the partner', async ({
  page,
}) => {
  await page.route('**/api/japanese-classroom/voices', (r) => r.fulfill({ json: catalog }));
  await page.route('**/api/english-classroom', (r) =>
    r.fulfill({ status: 503, json: { error: 'offline' } }),
  );
  const sent: string[] = [];
  await page.route('**/api/pronunciation/local/reference', (r) => {
    const body = r.request().postDataBuffer()!.toString('utf8');
    sent.push(body);
    return r.fulfill({
      headers: { 'x-voice-actual': 'f5' },
      contentType: 'audio/wav',
      body: Buffer.from(wav, 'base64'),
    });
  });
  await page.goto('/english');
  const open = page.getByRole('button', { name: 'TTS 设置', exact: true });
  await open.click();
  const panel = page.getByRole('region', { name: '本机英语语音' });
  await expect(page.getByRole('button', { name: '测试服务商', exact: true })).toBeVisible();
  const choose = panel.getByLabel('本机英语引擎');
  await choose.selectOption('f5');
  await panel.getByLabel('对话搭档').selectOption('am_michael');
  await panel.getByRole('button', { name: '试听搭档' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toContain('name="englishEngine"\r\n\r\nf5');
  expect(sent[0]).toContain('name="voice"\r\n\r\nam_michael');
  await choose.selectOption('auto');
  await page.reload();
  await open.click();
  await expect(choose).toHaveValue('auto');
  await expect(panel.getByLabel('对话搭档')).toHaveValue('am_michael');
});

test('a cache error releases the preview button and explains the failure', async ({ page }) => {
  await page.route('**/api/japanese-classroom/voices', (r) => r.fulfill({ json: catalog }));
  await page.route('**/api/english-classroom', (r) => r.fulfill({ status: 503, json: {} }));
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ status: 503, json: { errorCode: 'ENGLISH_PROMPT_CACHE' } }),
  );
  await page.goto('/english');
  await page.getByRole('button', { name: 'TTS 设置', exact: true }).click();
  const panel = page.getByRole('region', { name: '本机英语语音' });
  const listen = panel.getByRole('button', { name: '试听主声' });
  await listen.click();
  await expect(panel.getByText(/无法写入英语参考音缓存/)).toBeVisible();
  await expect(listen).toBeEnabled();
});
