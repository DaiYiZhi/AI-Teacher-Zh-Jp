import { test, expect } from '../fixtures/base';
import { createSettingsStorage, SETTINGS_KV_KEY } from '../fixtures/test-data/settings';

const endpoint = '**/api/english-classroom';
const bundle = {
  topicTitle: '第一次参加读书会',
  genreLabel: '口语对话',
  vocabCards: [
    { term: 'hello', gloss: '你好', sentence: 'Hello, I am Ann.', translation: '你好，我叫安。' },
    { term: 'my name', gloss: '我的名字', sentence: 'My name is Ann.', translation: '我叫安。' },
  ],
  roleplayTurns: [
    { partnerEn: 'Hello!', taskZh: '向对方问好。', sampleEn: 'Hi there!' },
    { partnerEn: 'Your name?', taskZh: '介绍你的名字。', sampleEn: 'My name is Ann.' },
    { partnerEn: 'Is that Amy?', taskZh: '纠正对方的误会。', sampleEn: 'No, I am Ann.' },
  ],
};

test('the first lesson uses the saved English model and leaves an existing draft intact on failure', async ({
  page,
}) => {
  await page.addInitScript(({ key, settings }) => localStorage.setItem(key, settings), {
    key: SETTINGS_KV_KEY + ':en',
    settings: createSettingsStorage({
      providerId: 'custom-test',
      modelId: 'lesson-model',
      providersConfig: {
        'custom-test': {
          enabled: true,
          name: 'Test provider',
          type: 'openai',
          apiKey: 'fixture-key',
          models: [{ id: 'lesson-model', name: 'Lesson model' }],
        },
      },
    }),
  });
  const requests: string[] = [];
  await page.route(endpoint, (route) => {
    const req = route.request();
    requests.push(req.postDataJSON().action);
    expect(req.headers()['x-model']).toBe('custom-test:lesson-model');
    expect(req.postDataJSON().thinkingConfig.mode).toBe('disabled');
    return route.fulfill({ status: 429, json: { error: '模型服务限流' } });
  });
  await page.goto('/english');
  await expect(page.getByText(/模型服务限流/)).toBeVisible();
  const draft = page.getByLabel('破冰日常交流');
  await draft.fill('Hello, I am Lin.');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'AI 现做全新一课', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.getByText(/模型服务限流/)).toBeVisible();
  await expect(draft).toHaveValue('Hello, I am Lin.');
  expect(requests).toEqual(['author_live', 'author_live']);
});

test('a failed lesson stays offline until retry, and a failed greeting runs only once', async ({
  page,
}) => {
  const actions: string[] = [];
  await page.route(endpoint, (route) => {
    const { action } = route.request().postDataJSON();
    actions.push(action);
    if (action === 'author_live' && actions.length > 1) {
      return route.fulfill({ json: { success: true, result: bundle } });
    }
    return route.fulfill({ status: 503, json: { error: '模型连接失败' } });
  });
  await page.goto('/english');
  const retry = page.getByRole('button', { name: 'AI 现做全新一课', exact: true });
  await expect(page.getByText(/模型连接失败/)).toBeVisible();
  await page.waitForTimeout(350); // Allow several of the former 60 ms retry cycles.
  expect(actions).toEqual(['author_live']);
  await retry.click();
  await expect(page.getByText(/AI 现做专属课 · 第一次参加读书会/)).toBeVisible();
  await expect.poll(() => actions.includes('turn')).toBe(true);
  await expect(retry).toBeEnabled();
  await page.waitForTimeout(350);
  expect(actions).toEqual(['author_live', 'author_live', 'turn']);
  await expect(page.getByRole('button', { name: '本地记录 (1)', exact: true })).toBeVisible();
});

test('cancelling the first automatic lesson does not silently restart it', async ({ page }) => {
  const actions: string[] = [];
  await page.route(endpoint, async (route) => {
    actions.push(route.request().postDataJSON().action);
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ json: { result: bundle } });
  });
  await page.goto('/english');
  await expect.poll(() => actions.length).toBe(1);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.waitForTimeout(900);
  await expect(page.getByRole('button', { name: 'AI 现做全新一课', exact: true })).toBeEnabled();
  await expect(page.getByText(/AI 现做专属课/)).toHaveCount(0);
  expect(actions).toEqual(['author_live']);
});
