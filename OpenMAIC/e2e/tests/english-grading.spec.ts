import { test, expect } from '../fixtures/base';

test('the tutor checks generated answers locally and persists both the explanation and the current question', async ({
  page,
}) => {
  const requests: string[] = [];
  const guide = {
    method:
      '先听问候语后面的人名，再听与房间有关的数字。第二遍把两条信息分别记下，检查有没有听混。',
    demo: 'Hello, I am Jo.',
    meaning: '我是乔，名字跟在 am 的后面。',
    contrast: 'I am Sam.',
    note: '换名字就可以介绍不同的人，其他结构不用改变。',
  };
  const pack = {
    source: 'Hello, I am Lin. Room three.',
    task: '先选择人名，再用英文单词填写听到的房间号。',
    items: [
      {
        kind: 'choice',
        prompt: '说话人叫什么？',
        choices: ['Sam', 'Lin'],
        answer: 'Lin',
        why: '人名在 I am 后面。',
      },
      {
        kind: 'gap',
        prompt: '请用一个英文单词写房间号。',
        answer: 'three',
        why: '录音中说的是三号房间。',
      },
    ],
  };
  await page.route('**/api/english-classroom', async (route) => {
    const data = route.request().postDataJSON();
    requests.push(data.action);
    if (data.withGuide) return route.fulfill({ json: { result: { guide, pack } } });
    await route.abort();
  });
  await page.goto('/english');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: /听名字与数字/ }).click();
  await button('AI 生成本课').click();
  await expect(page.getByText(guide.method)).toBeVisible();
  await page.getByRole('button', { name: /Lin/ }).click();
  await button('核对答案').click();
  await expect(page.getByText('回答正确')).toBeVisible();
  await button('下一题').click();
  await expect(page.getByText(pack.items[1].prompt)).toBeVisible();
  await page.reload();
  await expect(page.getByText(guide.contrast, { exact: true })).toBeVisible();
  const answer = page.getByLabel('本题回答');
  await answer.fill('four');
  await button('核对答案').click();
  await expect(page.getByText(/参考答案.*three/)).toBeVisible();
  await answer.fill('  tHＲＥe。');
  await button('核对答案').click();
  await expect(page.getByText('回答正确')).toBeVisible();
  expect(requests).toEqual(['generate']);
});

test('an open response cannot block the objective score or cause a second attempt', async ({
  page,
}) => {
  const ids: string[] = [];
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/api/english-classroom', async (route) => {
    ids.push(route.request().postDataJSON().id);
    await wait;
    await route.fulfill({
      json: {
        result: {
          tip: '开放题已核对。',
          example: 'I get up at seven.',
          followUp: '下一步是什么？',
          review: false,
        },
      },
    });
  });
  await page.goto('/english');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: /听名字与数字/ }).click();
  await button('习题与试卷').click();
  await page
    .getByRole('group', { name: '第 1 题答案' })
    .getByRole('button', { name: /Lin/ })
    .click();
  await page.getByLabel('第 2 题答案').fill('１');
  await button('交卷批改').click();
  await expect(page.getByText('客观题答对 2 / 2')).toBeVisible();
  expect(ids).toEqual([]);
  await page.getByLabel('课程级别').selectOption('A1');
  await page.getByRole('button', { name: /说出一天的安排/ }).click();
  await page.getByLabel('出题范围').selectOption('review');
  await button('本地换卷').click();
  await page
    .getByRole('group', { name: '第 1 题答案' })
    .getByRole('button', { name: /Jo/ })
    .click();
  await page.getByLabel('第 2 题答案').fill('2');
  await page.getByLabel('第 3 题答案').fill('I get up at seven.');
  await button('交卷批改').click();
  try {
    await expect(page.getByText('客观题答对 2 / 2')).toBeVisible();
    await expect(page.getByText(/客观题已判分/)).toBeVisible();
    await expect.poll(() => ids).toEqual(['routine']);
  } finally {
    resume();
  }
  await expect(page.getByText(/开放题已核对/)).toBeVisible();
  const book = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('english-study-v1:progress')!),
  );
  expect(book.foundation.routine.attempts).toBe(1);
  expect(book.foundation['first-numbers'].attempts).toBe(2);
});

test('a mobile learner can enter the final unit from the outline and filter it by skill', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/english');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('查看考纲').click();
  const outline = page.getByRole('dialog');
  await outline.getByRole('button', { name: 'C2', exact: true }).click();
  await outline.getByRole('button', { name: /从多方证据到独立建议/ }).click();
  await button('选课与搜索').click();
  await page.getByLabel('搜索本级课程').fill('从多方证据到独立建议');
  await page.getByLabel('按技能筛选').selectOption('writing');
  const matching = page.getByRole('navigation', { name: '本级课程' }).getByRole('button');
  await expect(matching).toHaveCount(3);
  await matching.last().click();
  await expect(page.getByText(/C2 · 第 268 课/)).toBeVisible();
  await expect(page.getByText(/至少 250 词/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
