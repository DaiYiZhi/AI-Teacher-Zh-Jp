import { test, expect } from '../fixtures/base';
import { course } from '../../lib/english-classroom/course';
import { buildTutorial, reviewSteps, type Mark } from '../../lib/english-classroom/tutorial';

test('90-minute lesson retains a corrected slip, saves speech rounds and finishes after an independent repair', async ({
  page,
}) => {
  test.setTimeout(90000);
  const messages: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') messages.push(m.text().slice(0, 250));
  });
  page.on('pageerror', (e) => messages.push(e.message));
  const calls: string[] = [];
  await page.route('**/api/english-classroom', (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await page.goto('/english');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('私教模式').selectOption('local');
  const unit = course('Academic')[0];
  const plan = buildTutorial(unit, 'Academic');
  const tasks = [...plan.steps];
  const marks: Mark[] = [];
  const key = 'english-study-v1:tutor:foundation:first-hello';
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}'), key);
  const target = tasks.findIndex((t) => t.phase === 1 && t.pack.items[t.index].kind === 'gap');
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i],
      item = task.pack.items[task.index];
    if (i < tasks.length - 1) await expect(button('完成本课')).toHaveCount(0);
    await expect(page.getByText(item.prompt, { exact: true }).first()).toBeVisible();
    if (task.phase === 6) {
      await expect(button('给点提示')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /单词本/ })).toHaveCount(0);
      await expect(page.getByText('查看听力原文')).toHaveCount(0);
    }
    if (i === target) {
      await page.getByLabel('本题回答').fill('incorrect');
      await button('核对答案').click();
      await expect(page.getByText(/已安排课末回练/)).toBeVisible();
      await page.getByLabel('本题回答').fill('draft');
      await expect.poll(async () => (await saved()).draft).toBe('draft');
      await page.reload();
      await expect(page.getByLabel('本题回答')).toHaveValue('draft');
      await expect(page.getByText('待练 1', { exact: true })).toBeVisible();
    }
    if (task.round === 2) {
      await page.reload();
      await expect(page.getByText('上一轮你说')).toBeVisible();
      expect((await saved()).dialogue).toHaveLength(2);
    }
    if (item.choices) {
      await page
        .getByRole('group', { name: '本题回答' })
        .getByRole('button')
        .nth(item.choices.indexOf(item.answer))
        .click();
    } else
      await page
        .getByLabel('本题回答')
        .fill(item.kind === 'gap' ? item.answer.toUpperCase() : item.answer);
    await button(item.kind === 'open' ? '检查回答' : '核对答案').click();
    if (item.kind !== 'open')
      await expect(page.getByText('回答正确', { exact: true })).toBeVisible();
    marks.push(i === target ? 'missed' : item.kind === 'open' ? 'self' : 'correct');
    if (i === target) tasks.push(...reviewSteps(plan, marks));
    await page.getByRole('button', { name: /^(已掌握，)?(下一题|进入.+|完成本课)$/ }).click();
  }
  await expect(page.getByRole('heading', { name: '本课复盘' })).toBeVisible();
  expect((await saved()).marks).toEqual(marks);
  expect((await saved()).dialogue).toHaveLength(5);
  await expect(page.getByText(/待练 1/)).toHaveCount(0);
  const progress = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('english-study-v1:progress')!),
  );
  expect(progress.foundation['first-hello']).toMatchObject({
    done: true,
    attempts: 1,
    review: false,
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: '本课复盘' })).toBeVisible();
  expect(calls).toEqual([]);
  expect(messages).toEqual([]);
});

test('phone word cards persist saved expressions and support a separate spelling queue', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/english');
  const book = page.getByRole('button', { name: /单词本/ });
  await book.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '听词', exact: true })).toHaveCount(8);
  await dialog.getByRole('button', { name: '收藏 Good morning' }).click();
  await dialog.getByRole('button', { name: '返回课堂' }).click();
  await page.reload();
  await book.click();
  await dialog.getByRole('button', { name: '已收藏 1' }).click();
  await dialog.getByRole('button', { name: '拼写练习' }).click();
  await dialog.getByLabel('单词本拼写').fill('morning');
  await dialog.getByRole('button', { name: '核对拼写' }).click();
  await expect(dialog.getByText(/参考写法/)).toBeVisible();
  await dialog.getByLabel('单词本拼写').fill(' GOOD   morning。');
  await dialog.getByRole('button', { name: '核对拼写' }).click();
  await dialog.getByRole('button', { name: '记住了，下一词' }).click();
  await expect(dialog.getByText('这组词已经练完。')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '待复习 0' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '返回词卡' }).click();
  await expect(dialog.getByRole('button', { name: '待复习 0' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '已收藏 1' })).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('completed legacy lessons remain available alongside the new full lesson', async ({
  page,
}) => {
  await page.goto('/english');
  await page.getByLabel('私教模式').waitFor();
  await page.evaluate(() => {
    localStorage.setItem(
      'english-study-v1:tutor:foundation:first-hello',
      JSON.stringify({
        variant: 0,
        step: 0,
        turns: [],
        draft: 'Hi, I am Jo.',
        review: false,
        finished: true,
      }),
    );
  });
  await page.reload();
  await expect(page.getByText('之前的短课已完成')).toBeVisible();
  await page.getByRole('button', { name: '开始完整课' }).click();
  await expect(page.getByText('90 分钟私教课', { exact: false })).toBeVisible();
  await expect(page.getByLabel('本题回答')).toHaveValue('');
});

test('classroom timer excludes pauses and long idle periods, then continues on reload', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/english');
  await page.getByRole('button', { name: '暂停计时' }).waitFor();
  await page.clock.runFor(5000);
  await page.getByRole('button', { name: '暂停计时' }).click();
  const paused = page.getByText(/已暂停 \d+:\d+/);
  await expect(paused).toBeVisible();
  const previous = await paused.innerText();
  await page.clock.runFor(10000);
  expect(await paused.innerText()).toBe(previous);
  await page.getByRole('button', { name: '继续计时' }).click();
  await page.clock.fastForward(181000);
  await expect(paused).toBeVisible();
  await page.getByRole('button', { name: '继续计时' }).click();
  await page.clock.runFor(3000);
  await expect(page.getByText(/已学习 \d+:\d+/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/已学习 0:0[7-9]|已学习 0:1[0-9]/)).toBeVisible();
});

test('the five-turn activity sends previous learner turns, never previous objective answers', async ({
  page,
}) => {
  await page.goto('/english');
  await page.getByLabel('私教模式').waitFor();
  const plan = buildTutorial(course('Academic')[0], 'Academic');
  const step = plan.steps.findIndex((t) => t.phase === 4);
  const session = {
    step,
    variant: 0,
    turns: [],
    draft: '',
    finished: false,
    review: false,
    marks: plan.steps
      .slice(0, step)
      .map((t) => (t.pack.items[t.index].kind === 'open' ? 'self' : 'correct')),
  };
  await page.evaluate(
    (s) => localStorage.setItem('english-study-v1:tutor:foundation:first-hello', JSON.stringify(s)),
    session,
  );
  const sent: string[][] = [];
  await page.route('**/api/english-classroom', async (route) => {
    const data = route.request().postDataJSON();
    sent.push(data.previousRounds ?? []);
    await route.fulfill({
      json: {
        result: {
          tip: '注意前后的称呼要一致。',
          example: 'Hi, I am Lee.',
          followUp: '换个说法呢？',
          review: false,
        },
      },
    });
  });
  await page.reload();
  const previous: string[] = [];
  for (const text of [
    'Good morning, I am Lee.',
    'My name is Lee.',
    'What is your name?',
    'Nice to meet you.',
    'Hi, my name is Lee. And you?',
  ]) {
    await page.getByLabel('本题回答').fill(text);
    await page.getByRole('button', { name: '提交给私教' }).click();
    await page.getByRole('button', { name: /已掌握，/ }).click();
    expect(sent.at(-1)).toEqual(previous);
    previous.push(text);
  }
  expect(sent).toHaveLength(5);
});
