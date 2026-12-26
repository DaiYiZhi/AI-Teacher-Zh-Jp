import { test, expect } from '../fixtures/base';

const endpoint = '**/api/english-classroom';
const audio = {
  source: 'The hidden recording mentions the office near the entrance.',
  items: [
    {
      kind: 'multi',
      prompt: 'Which two places are open?',
      choices: ['Office', 'Shops', 'Café', 'Kitchen', 'Library'],
      answer: 'A,E',
      why: '录音确认了两个地点。',
    },
  ],
};
const article = {
  source: '[A] The docks open at six.\n\n[B] Boats take passengers to the island.',
  items: ['Early opening', 'Island transport'].map((answer, i) => ({
    prompt: 'Paragraph ' + (i ? 'B' : 'A'),
    kind: 'choice',
    bank: true,
    choices: ['Early opening', 'School life', 'Island transport', 'Free entry'],
    answer,
    why: '根据段落主旨判断。',
  })),
};

test('learners can pin a listening format, rotate reading, and grade both after reloading', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('english-study-v1:tab-v3', JSON.stringify('generalize')),
  );
  const requests: unknown[] = [];
  await page.route(endpoint, (route) => {
    const { action, exercise } = route.request().postDataJSON();
    requests.push({ action, exercise });
    const listening = exercise.mode === 'listening';
    return route.fulfill({
      json: {
        result: {
          topicTitle: listening ? '开放地点' : '海岛渡船',
          genreLabel: listening ? '讲座多选' : '标题配对',
          difficultyNote: '检查材料中的信息。',
          pack: { ...(listening ? audio : article), exercise },
        },
      },
    });
  });
  await page.goto('/english');
  const listening = page.getByLabel('听力题型', { exact: true });
  const reading = page.getByLabel('阅读题型', { exact: true });
  await expect(reading.locator('option:checked')).toHaveText(/轮换.*段落标题/);
  await page.getByLabel('听力材料', { exact: true }).selectOption('lecture');
  await listening.selectOption('multiple');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'AI 现编一组泛化题' }).click();
  const first = page.getByRole('group', { name: '泛化第 1 题答案' });
  await expect(first).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests).toEqual(
    expect.arrayContaining([
      {
        action: 'generalize',
        exercise: { mode: 'listening', material: 'lecture', question: 'multiple' },
      },
      {
        action: 'generalize',
        exercise: { mode: 'reading', material: 'article', question: 'headings' },
      },
    ]),
  );
  await expect(page.getByText(audio.source)).toHaveCount(0);
  await expect(page.getByRole('list', { name: '配对选项' })).toHaveCount(1);
  await first.getByText('Library').click();
  await first.getByText('Office').click();
  await expect(first.getByRole('button', { name: /Shops/ })).toBeDisabled();
  await page.getByLabel('泛化第 2 题答案').selectOption('Early opening');
  await page.getByLabel('泛化第 3 题答案').selectOption('Island transport');
  await page.reload();
  await expect(reading.locator('option:checked')).toHaveText(/轮换.*观点判断/);
  await expect(listening).toHaveValue('multiple');
  await expect(page.getByLabel('听力材料', { exact: true })).toHaveValue('lecture');
  await page.getByRole('button', { name: '交卷批改并展开原文解析' }).click();
  await expect(page.getByText(/本次泛化客观题答对 3 \/ 3/)).toBeVisible();
  await expect(page.getByText(audio.source)).toBeVisible();
  await page.getByRole('button', { name: '习题与试卷' }).click();
  await page.getByLabel('题型卷面').selectOption('exam_mix');
  await expect(listening).toHaveValue('auto');
  await expect(reading).toHaveValue('auto');
  expect(requests).toHaveLength(2);
});

test('mixed worksheets keep custom formats and hide the monologue until review', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('english-study-v1:tab-v3', JSON.stringify('paper')),
  );
  const formats: unknown[] = [];
  await page.route(endpoint, (route) => {
    const { action, exercise, avoidSources } = route.request().postDataJSON();
    expect(action).toBe('generate');
    expect(avoidSources?.length ?? 0).toBeLessThanOrEqual(4);
    formats.push(exercise);
    return route.fulfill({
      json: { result: { ...(exercise.mode === 'listening' ? audio : article), exercise } },
    });
  });
  await page.goto('/english');
  await page.getByLabel('题型卷面').selectOption('exam_mix');
  await page.getByLabel('听力材料', { exact: true }).selectOption('tour');
  await page.getByLabel('听力题型', { exact: true }).selectOption('multiple');
  await page.getByLabel('阅读材料', { exact: true }).selectOption('report');
  await page.getByLabel('阅读题型', { exact: true }).selectOption('headings');
  await page.getByRole('button', { name: 'AI 自由出真题' }).click();
  await expect(page.getByRole('list', { name: '配对选项' })).toBeVisible();
  await expect(page.getByText('Which two places are open?', { exact: false })).toBeVisible();
  await expect(page.getByText(audio.source)).toHaveCount(0);
  await expect(page.getByText(/The docks open at six/)).toBeVisible();
  expect(formats).toEqual([
    { mode: 'listening', material: 'tour', question: 'multiple' },
    { mode: 'reading', material: 'report', question: 'headings' },
  ]);
});

test('a failed custom lesson keeps the current lesson and the next automatic selection', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('english-study-v1:active', JSON.stringify('first-numbers')),
  );
  const requests: unknown[] = [];
  await page.route(endpoint, (route) => {
    requests.push(route.request().postDataJSON().exercise);
    return route.fulfill({ status: 502, json: { error: '未生成指定题型' } });
  });
  await page.goto('/english');
  const question = page.getByLabel('听力题型', { exact: true });
  await expect(question.locator('option:checked')).toHaveText(/轮换.*笔记填空/);
  await page.getByLabel('听力材料', { exact: true }).selectOption('interview');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'AI 现做全新一课', exact: true }).click();
  await expect(page.getByText(/未生成指定题型/)).toBeVisible();
  expect(requests).toEqual([{ mode: 'listening', material: 'interview', question: 'notes' }]);
  await expect(question.locator('option:checked')).toHaveText(/轮换.*笔记填空/);
  await expect(page.getByLabel('听力材料', { exact: true })).toHaveValue('interview');
});
