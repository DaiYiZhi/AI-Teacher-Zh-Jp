import { test, expect } from '../fixtures/base';
import { createSettingsStorage, SETTINGS_KV_KEY } from '../fixtures/test-data/settings';

test('shared TTS lets a teacher audition and save each language without re-entering a key', async ({
  page,
}) => {
  const original = { en: 'Cherry', partner: 'Ethan', ja: 'Ono Anna', zh: 'Serena' };
  const seed = () => ({
    revision: 'saved',
    hasKey: true,
    config: {
      kind: 'tts',
      enabled: true,
      provider: 'qwen-tts',
      model: 'qwen3-tts-flash',
      baseUrl: '',
      voices: { ...original },
    },
  });
  const saved = { en: seed(), ja: seed() };
  const previews: string[] = [];
  await page.route('**/api/teacher-admin', (r) =>
    r.fulfill({ json: { host: 'school.example', learners: [] } }),
  );
  await page.route('**/api/teacher-admin/keys**', async (r) => {
    const req = r.request();
    const lang = new URL(req.url()).searchParams.get('language') as 'en' | 'ja';
    if (req.method() !== 'GET') {
      const { config, revision, preview, apiKey } = req.postDataJSON();
      expect(apiKey).toBe('');
      expect(revision).toBe(saved[lang].revision);
      expect(config.provider).toBe('qwen-tts');
      if (req.method() === 'POST') {
        previews.push([lang, preview, config.voices[preview]].join('/'));
        return r.fulfill({
          json: {
            format: 'wav',
            base64: 'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA',
          },
        });
      }
      expect(req.method()).toBe('PUT');
      saved[lang] = { config, revision: 'new-' + lang, hasKey: true };
    }
    return r.fulfill({ json: { tts: saved[lang] } });
  });
  await page.goto('/teacher-admin');
  const panel = page.getByRole('region', { name: '语音合成 TTS' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const select = (name: string) => panel.getByRole('combobox', { name, exact: true });
  await button('共享 TTS 音色').click();
  await expect(select('英语主声')).toHaveValue('Cherry');
  await expect(panel.locator('input[type="password"]')).toHaveCount(0);
  await select('英语主声').selectOption('');
  const manual = panel.getByLabel('英语主声 ID', { exact: true });
  await manual.pressSequentially('Li-test-id');
  await expect(manual).toHaveValue('Li-test-id');
  await select('英语主声').selectOption('Jennifer');
  await select('英语对话搭档').selectOption('Aiden');
  await button('试听英语对话搭档').click();
  await expect.poll(() => previews).toEqual(['en/partner/Aiden']);
  expect(saved.en.config.voices).toEqual(original);
  await button('日语课堂').click();
  await select('中文讲解').selectOption('Kai');
  await button('试听中文讲解').click();
  await expect.poll(() => previews.at(-1)).toEqual('ja/zh/Kai');
  await button('保存并共享').click();
  await expect(panel.getByText(/音色已保存/)).toBeVisible();
  await button('英语课堂').click();
  await expect(select('英语主声')).toHaveValue('Jennifer');
  await button('保存并共享').click();
  await expect(panel.getByText(/音色已保存/)).toBeVisible();
  expect(saved.en.config.voices).toEqual({ ...original, en: 'Jennifer', partner: 'Aiden' });
  expect(saved.ja.config.voices).toEqual({ ...original, zh: 'Kai' });
  await page.reload();
  await expect(select('英语对话搭档')).toHaveValue('Aiden');
  await button('日语课堂').click();
  await expect(select('中文讲解')).toHaveValue('Kai');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('admin imports the selected language and keeps the other three configurations intact', async ({
  page,
}) => {
  test.setTimeout(80000);
  const updates: string[] = [];
  await page.route('**/api/teacher-admin', (r) =>
    r.fulfill({ json: { host: 'school.example', learners: [] } }),
  );
  await page.route('**/api/teacher-admin/keys**', async (r) => {
    const request = r.request();
    const lang = new URL(request.url()).searchParams.get('language');
    if (request.method() === 'GET') return r.fulfill({ json: {} });
    const { config, apiKey } = request.postDataJSON();
    updates.push([lang, config.kind, config.model, apiKey].join('/'));
    return r.fulfill({ json: { [config.kind]: { hasKey: true, revision: 'test-only', config } } });
  });
  const fixtures = ['en', 'ja'].map((lang) =>
    createSettingsStorage({
      modelId: 'model-' + lang,
      providerId: 'openai',
      providersConfig: { openai: { apiKey: 'mock-chat-' + lang } },
      ttsProviderId: 'openai-tts',
      ttsVoice: lang === 'en' ? 'alloy' : 'echo',
      ttsProvidersConfig: {
        'openai-tts': { apiKey: 'mock-speech-' + lang, modelId: 'speech-' + lang },
      },
    }),
  );
  await page.addInitScript(
    ({ key, fixtures }) => {
      localStorage.setItem(key + ':en', fixtures[0]);
      localStorage.setItem(key + ':ja', fixtures[1]);
    },
    { key: SETTINGS_KV_KEY, fixtures },
  );
  await page.goto('/teacher-admin#shared-keys');
  const panel = page.locator('#shared-keys');
  const chat = panel.getByRole('region', { name: '对话模型' });
  const speech = panel.getByRole('region', { name: '语音合成 TTS' });
  for (const lang of ['en', 'ja']) {
    await panel.getByRole('button', { name: lang === 'en' ? '英语课堂' : '日语课堂' }).click();
    for (const [section, type] of [
      [chat, 'chat'],
      [speech, 'speech'],
    ] as const) {
      await section.getByRole('button', { name: /从本机课堂导入/ }).click();
      await expect(section.locator('input[type="password"]')).toHaveValue(
        'mock-' + type + '-' + lang,
      );
      await section.getByRole('button', { name: '保存并共享' }).click();
      await expect(section.getByText('共享中')).toBeVisible();
      await expect(section.locator('input[type="password"]')).toHaveValue('');
    }
    await expect(speech.getByLabel(lang === 'en' ? '英语主声' : '日语示范')).toHaveValue(
      lang === 'en' ? 'alloy' : 'echo',
    );
    await expect(speech.getByLabel(lang === 'en' ? '日语示范' : '英语主声')).toHaveCount(0);
  }
  expect(updates).toEqual([
    'en/chat/model-en/mock-chat-en',
    'en/tts/speech-en/mock-speech-en',
    'ja/chat/model-ja/mock-chat-ja',
    'ja/tts/speech-ja/mock-speech-ja',
  ]);
  await panel.getByRole('button', { name: '英语课堂' }).click();
  await expect(chat.getByLabel('模型 ID')).toHaveValue('model-en');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('local English voice is applied to the lesson and retained after provider changes and reload', async ({
  page,
}) => {
  const voices: string[] = [];
  await page.route('**/api/pronunciation/local/reference', async (route) => {
    const data = route.request().postDataBuffer()?.toString('utf8');
    voices.push(data?.match(/name="voice"\r\n\r\n([^\r]+)/)?.[1] ?? '');
    await route.fulfill({
      contentType: 'audio/wav',
      body: Buffer.from(
        'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA',
        'base64',
      ),
    });
  });
  await page.goto('/english');
  const settings = page.locator('[data-slot=dialog-content]').last();
  const open = page.getByRole('button', { name: 'TTS 设置', exact: true });
  await open.click();
  const lemonade = settings.getByRole('button', { name: /Lemonade TTS/ }).first();
  await lemonade.click();
  const voice = settings.getByRole('combobox', { name: /英语音色/ });
  await voice.selectOption('bm_george');
  await settings
    .getByRole('button', { name: /OpenAI TTS/ })
    .first()
    .click();
  await lemonade.click();
  await expect(voice).toHaveValue('bm_george');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '听示范', exact: true }).first().click();
  await expect.poll(() => voices).toEqual(['bm_george']);
  await page.reload();
  await open.click();
  await expect(voice).toHaveValue('bm_george');
  await voice.selectOption('af_bella');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '听示范', exact: true }).first().click();
  await expect.poll(() => voices.at(-1)).toBe('af_bella');
});

test('each language retains its own browser API key and voice when navigating between classrooms', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/english');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = page.locator('[data-slot=dialog-content]').last();
  async function edit(id: string) {
    await settings
      .getByRole('button', { name: /OpenAI TTS/ })
      .first()
      .click();
    const key = settings.locator('input[name=tts-api-key-openai-tts]');
    await expect(key).toHaveValue('');
    await key.fill('fixture-' + id);
    await settings.locator('select:visible').last().selectOption(id);
    await page.keyboard.press('Escape');
  }
  await button('TTS 设置').click();
  await edit('alloy');
  await page.getByRole('link', { name: '日语课堂' }).click();
  await page
    .getByRole('link', { name: /大课习题/ })
    .first()
    .waitFor({ timeout: 40000 });
  await button('模型设置').click();
  await settings
    .getByRole('button', { name: /语音合成|Text.to.Speech|TTS Setting/i })
    .first()
    .click();
  await edit('echo');
  await page.getByRole('link', { name: '英语私教' }).click();
  await button('TTS 设置').click();
  await settings
    .getByRole('button', { name: /OpenAI TTS/ })
    .first()
    .click();
  await expect(settings.locator('input[name=tts-api-key-openai-tts]')).toHaveValue('fixture-alloy');
  await expect(settings.locator('select:visible').last()).toHaveValue('alloy');
  const keys = await page.evaluate(
    (key) =>
      ['en', 'ja'].map(
        (lang) => JSON.parse(localStorage.getItem(key + ':' + lang)!).state.ttsVoice,
      ),
    SETTINGS_KV_KEY,
  );
  expect(keys).toEqual(['alloy', 'echo']);
});

test('shared sessions adopt server defaults, refresh, and scope personal choices by language', async ({
  page,
}) => {
  test.setTimeout(90000);
  const tts: Record<string, string>[] = [];
  const chatHeaders: Record<string, string>[] = [];
  let rev = 1;
  await page.route('**/ai/teacher/api/activity**', (r) => {
    if (r.request().method() === 'POST') return r.fulfill({ status: 204 });
    const lang = new URL(r.request().url()).searchParams.get('language');
    return r.fulfill({
      json: {
        preview: true,
        services: {
          chat: {
            provider: 'openai',
            model: lang + '-chat-' + rev,
            revision: lang + '-chat-' + rev,
          },
          tts: { provider: 'openai-tts', model: lang + '-tts', revision: lang + '-tts-' + rev },
        },
      },
    });
  });
  await page.route('**/ai/teacher/api/english-classroom', (r) => {
    chatHeaders.push(r.request().headers());
    return r.fulfill({
      json: {
        result: {
          tip: '表达自然。',
          example: 'Hello, I am May.',
          followUp: 'And you?',
          review: false,
        },
      },
    });
  });
  await page.route('**/ai/teacher/api/generate/tts', (r) => {
    tts.push(r.request().postDataJSON());
    return r.fulfill({
      json: {
        base64: 'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA',
        format: 'wav',
      },
    });
  });
  const res = await page.goto('/ai/teacher/english');
  test.skip(res?.status() === 404, 'Shared classroom disabled on this server');
  await expect(page.getByText('en-chat-1', { exact: true })).toBeVisible({ timeout: 20000 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('听示范').click();
  await expect.poll(() => tts.length).toBe(1);
  expect(Object.keys(tts[0]).sort()).toEqual(['audioId', 'teacherVoice', 'text', 'ttsSpeed']);
  expect(tts[0].teacherVoice).toBe('en');
  await page.getByLabel('本题回答').fill('Hi, I am May.');
  await button('提交给私教').click();
  await expect.poll(() => chatHeaders.length).toBe(1);
  expect(chatHeaders[0]).not.toHaveProperty('x-api-key');
  expect(chatHeaders[0]).not.toHaveProperty('x-base-url');
  rev = 2;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('en-chat-2', { exact: true })).toBeVisible();
  await button('用个人设置 · AI').click();
  await page.getByRole('link', { name: '日语课堂' }).click();
  await expect(page.getByText('ja-chat-2', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('ja-tts', { exact: true })).toBeVisible();
  await page
    .getByRole('link', { name: /大课习题/ })
    .first()
    .waitFor({ timeout: 40000 });
  await button('音色语速').click();
  const dialog = page.getByRole('dialog', { name: '中日音色配对台' });
  await dialog.getByRole('button', { name: '仅听中文' }).click();
  await expect.poll(() => tts.some((t) => t.teacherVoice === 'zh')).toBe(true);
  await dialog.getByRole('button', { name: '仅听日语' }).click();
  await expect.poll(() => tts.some((t) => t.teacherVoice === 'ja'), { timeout: 30000 }).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: '英语私教' }).click();
  await page.waitForURL('**/ai/teacher/english');
  await expect(button('跟随课堂 · AI')).toBeVisible({ timeout: 25000 });
  await expect(page.getByText('en-tts', { exact: true })).toBeVisible();
});
