import { test, expect } from '../fixtures/base';
import type { Page } from '@playwright/test';

const lesson = '/japanese/lecture?unitId=N4-01&part=1';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/japanese-classroom/ja-kana', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/japanese-classroom/voices', (r) =>
    r.fulfill({ json: { jaVoices: [], zhVoices: [] } }),
  );
  await page.route('**/api/japanese-classroom/workspace', (r) =>
    r.fulfill({ json: { ok: true, recorded: 0, events: [] } }),
  );
});

test('lecture shows only the active workspace and retains the exam and slide while switching', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lesson);
  const click = (name: string) => button(page, name).click();
  await expect(button(page, '开始授课')).toBeInViewport();
  await expect(button(page, '课堂准备')).toHaveCount(1);
  await expect(button(page, '假名')).toHaveCount(1);
  await expect(page.getByText('组卷设置')).toHaveCount(0);
  await click('下一页');
  await expect(page.getByText(/^2 \/ \d+$/)).toBeVisible();
  await click('课堂准备');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/^2 \/ \d+$/)).toBeVisible();
  await click('导出');
  await expect(button(page, '讲义 PDF')).toBeVisible();
  await page.keyboard.press('Escape');
  await click('自学讲义');
  await expect(page.getByRole('navigation', { name: '大课六步教学流程' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '答题卡' })).toHaveCount(0);
  await expect(
    page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth),
  ).resolves.toBe(true);
  await click('句型语法');
  await click('统考');
  await page.getByText('组卷设置').click();
  await page.getByLabel('题量').selectOption('10');
  await click('本地出卷');
  await expect(page.getByRole('navigation', { name: '答题卡' }).getByRole('link')).toHaveCount(10);
  const choice = page.getByRole('radio').first();
  await choice.locator('..').click();
  await expect(choice).toBeChecked();
  await click('自学讲义');
  await expect(button(page, '句型语法')).toHaveAttribute('aria-current', 'step');
  await click('大屏授课');
  await expect(page.getByText(/^2 \/ \d+$/)).toBeVisible();
  await click('统考');
  await expect(choice).toBeChecked();
  await expect(button(page, '交卷批改')).toHaveCount(1);
  await click('交卷批改');
  await expect(button(page, '重做本卷')).toHaveCount(1);
  await expect(page).toHaveURL(/step=exam/);
  await page.reload();
  await expect(button(page, '统考')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: '答题卡' }).getByRole('link')).toHaveCount(10);
  await click('课程目录');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '第 2 讲', exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/part=2/);
  await expect(button(page, '统考')).toHaveAttribute('aria-pressed', 'true');
  await click('大屏授课');
  await expect(page.getByText(/^1 \/ \d+$/)).toBeVisible();
});

test('subtitles follow actual playback, not synthesis or an earlier slide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: string[] = [];
  const wav = localSegment();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/pronunciation/local/reference', async (r) => {
    const text =
      r
        .request()
        .postDataBuffer()
        ?.toString('utf8')
        .match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '';
    requests.push(text);
    await gate;
    await r.fulfill({ body: wav, contentType: 'audio/wav' }).catch(() => {});
  });
  const voices = page.waitForResponse(
    (r) => r.url().endsWith('/voices') && r.request().method() === 'POST',
  );
  await page.goto(lesson);
  await voices;
  const subtitles = page.getByRole('status', { name: '课堂字幕' });
  const click = (name: string) => button(page, name).click();
  await click('开始授课');
  await expect.poll(() => requests.length).toBeGreaterThan(1);
  await expect(subtitles).toContainText('正在准备语音');
  release();
  await expect(subtitles).toContainText('大家好。');
  await expect(subtitles).toBeInViewport({ ratio: 0.95 });
  expect(requests[0]).toContain('こんにちは');
  await expect(subtitles).toContainText('现在开始 N4 第 1 讲。');
  await expect(subtitles).toContainText('今天的学习重点');
  await click('暂停授课');
  await page.waitForTimeout(800);
  await expect(subtitles).toContainText('今天的学习重点');
  await click('继续授课');
  await expect(subtitles).toContainText('等重要表达');
  await click('下一页');
  await expect(subtitles).toContainText('动词和形容词变形');
  await expect(subtitles).toContainText('请跟着我大声朗读');
  await expect(subtitles).toContainText('原形');
  await expect(subtitles).toContainText('礼貌形');
  await click('课堂设置');
  await button(page, '中日双语').click();
  await page.keyboard.press('Escape');
  await expect(subtitles).toContainText('进入新语法前');
  await expect(subtitles.locator('[lang="ja"]')).toHaveCount(0);
});

test('classroom waits for personal answers, interleaves a new retry and keeps participation separate', async ({
  page,
}) => {
  await page.goto(lesson);
  const jump = page.getByLabel('板书目录');
  await expect(button(page, '下一页')).toBeEnabled();
  await jump.selectOption('work-variant-0-gr-n4-235');
  const card = page.locator('[data-task="variant-0-gr-n4-235"]');
  await expect(card).toBeVisible();
  const wrong = card.locator('button[data-selected]').filter({ hasText: 'だん' });
  await wrong.click();
  await expect(card.getByText(/参考答案/)).toHaveCount(0);
  await button(page, '提交答案').click();
  await expect(card.getByText('本次答错')).toBeVisible();
  const retry = 'work-retry-variant-0-gr-n4-235';
  await expect(jump.locator('option[value="' + retry + '"]')).toHaveCount(1);
  await page.reload();
  await expect(card.getByText('本次答错')).toBeVisible();
  await jump.selectOption(retry);
  await expect(page.locator('[data-task^=retry-]')).toBeVisible();
  await jump.selectOption('work-talk-0-gr-n4-235');
  await page.getByLabel('我的日语答案').fill('この機械が動かないんです。');
  await button(page, '提交并对照').click();
  await button(page, '能独立表达').click();
  await expect(page.getByText('已自评', { exact: true })).toBeVisible();
  await jump.selectOption('work-independent-gr-n4-235');
  await expect(button(page, '需要提示')).toHaveCount(0);
  await expect(button(page, '只看讲解')).toHaveCount(0);
  await page.getByLabel('授课方式').selectOption('group');
  await button(page, '全班已答，开始讲评').click();
  await jump.selectOption('slide-summary');
  await expect(page.getByText(/个人作答 2\//)).toBeVisible();
  await expect(page.getByText(/全班齐答 1 项/)).toBeVisible();
  await expect(page.getByText('客观题达标', { exact: true })).toHaveCount(0);
  await page.getByLabel('授课方式').selectOption('solo');
  await button(page, '回到未完成任务').click();
  await expect(page.locator('[data-task]')).toHaveCount(1);
  await clickReset();
  async function clickReset() {
    await button(page, '重新练习').click();
    await button(page, '清除本轮并重练').click();
    await expect(jump).toHaveValue('slide-opening');
    await expect(jump.locator('option[value="' + retry + '"]')).toHaveCount(0);
  }
});

test('personal live teaching inserts on a safe turn, restores the page and leaves the original deck intact', async ({
  page,
}) => {
  const seen: Record<string, unknown>[] = [];
  const sounds: string[] = [];
  await page.addInitScript(() =>
    localStorage.setItem(
      'jp-classroom-voice-prefs-v3',
      JSON.stringify({ jaVoice: 'jf_alpha', showLiveTranslation: false }),
    ),
  );
  await page.route('**/api/pronunciation/local/reference', (r) => {
    const form = r.request().postDataBuffer()!.toString('utf8');
    expect(form).toMatch(/name="language"\r\n\r\nja/);
    sounds.push(form.match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '');
    return r.fulfill({ body: localSegment(), contentType: 'audio/wav' });
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/japanese-classroom/lecture-ask', async (route) => {
    seen.push(route.request().postDataJSON());
    await gate;
    await route
      .fulfill({
        json: {
          result: {
            action: 'repair',
            board: [
              { ja: '名詞の後に気をつけましょう。', zh: '留意名词后面的形式。' },
              { ja: '今日は休みなんです。', zh: '今天休息。' },
              { ja: '今日は休むんです。', zh: '今天要休息。' },
            ],
            question: { ja: '明日はどうして来られないんですか。', zh: '明天为什么不能来？' },
            example: { ja: '明日は試験なんです。', zh: '明天有考试。' },
            reason: {
              ja: '試験は名詞ですから、なんですを使います。',
              zh: '考试是名词，接「なんです」。',
            },
          },
        },
      })
      .catch(() => {});
  });
  await page.goto(lesson);
  const jump = page.getByLabel('板书目录');
  await expect(button(page, '下一页')).toBeEnabled();
  const toggle = button(page, '实时教学');
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
  await jump.selectOption('work-variant-0-gr-n4-235');
  await page.locator('[data-task] button[data-selected]').filter({ hasText: 'だん' }).click();
  await button(page, '提交答案').click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toMatchObject({
    direct: true,
    teachingMode: 'ja_only',
    current: { mark: 'wrong' },
  });
  await button(page, '下一页').click();
  const anchor = await jump.inputValue();
  const original = await jump.evaluate(
    (s: HTMLSelectElement) => s.options[s.selectedIndex + 1].value,
  );
  release();
  await expect(toggle).toContainText('已备好');
  await expect(jump).toHaveValue(anchor);
  await expect.poll(() => sounds.length).toBe(1);
  await button(page, '下一页').click();
  const live = page.locator('[data-task^="live-"]');
  await expect(live).toContainText('名詞');
  await expect(live).not.toContainText('試験');
  await expect(live).not.toContainText('留意名词');
  await button(page, '继续授课').click();
  await expect.poll(() => sounds.some((s) => s.includes('明日'))).toBe(true);
  expect(sounds.filter((s) => s.includes('名詞'))).toHaveLength(1);
  expect(sounds.some((s) => s.includes('試験'))).toBe(false);
  await page.getByLabel('我的日语答案').fill('明日は仕事なんです。');
  await button(page, '提交并对照').click();
  await button(page, '能独立表达').click();
  await expect(live).toContainText('試験');
  await page.reload();
  await expect(live).toContainText('明日は仕事なんです。');
  await button(page, '返回原教案').click();
  await expect(jump).toHaveValue(original);
  await page.getByLabel('授课方式').selectOption('group');
  await expect(jump).toHaveValue(original);
  await expect(jump.locator('[value^="work-live-"]')).toHaveCount(0);
  await page.getByLabel('授课方式').selectOption('solo');
  await expect(jump).toHaveValue(original);
  await button(page, '重新练习').click();
  await button(page, '清除本轮并重练').click();
  await expect(jump.locator('[value^="work-live-"]')).toHaveCount(0);
  expect(seen).toHaveLength(1);
});

test('a free response triggers one decision before self-assessment and turning it off cancels insertion', async ({
  page,
}) => {
  let decisions = 0;
  await page.route('**/api/japanese-classroom/lecture-ask', async (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      direct: true,
      current: { mark: 'submitted', answer: '財布を忘れたんです。' },
    });
    decisions++;
    await r.fulfill({
      json: {
        result: {
          action: 'dialogue',
          board: [],
          question: { ja: 'どこに忘れたんですか。', zh: '忘在哪里了？' },
          example: { ja: '家に忘れたんです。', zh: '忘家里了。' },
          reason: { ja: '場所は「に」で言います。', zh: '用「に」表示遗忘的地点。' },
        },
      },
    });
  });
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  const toggle = button(page, '实时教学');
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
  const jump = page.getByLabel('板书目录');
  await jump.selectOption('work-talk-0-gr-n4-235');
  await page.getByLabel('我的日语答案').fill('財布を忘れたんです。');
  await button(page, '提交并对照').click();
  await expect(toggle).toContainText('已备好');
  await button(page, '还需练习').click();
  await toggle.click();
  await button(page, '下一页').click();
  await expect(jump).toHaveValue(/^work-follow-0-/);
  await expect(jump.locator('[value^="work-live-"]')).toHaveCount(0);
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(jump).toHaveValue(/^work-follow-0-/);
  expect(decisions).toBe(1);
});

function localSegment() {
  const wav = Buffer.alloc(44 + 16000 * 2 * 0.65);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);

  return wav;
}

test('lecture timing persists, keeps the running countdown and delays the next board', async ({
  page,
}) => {
  const wav = localSegment();
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  const settings = button(page, '时长设置');
  const seconds = page.getByLabel('答题倒计时', { exact: true });
  const gap = page.getByLabel('板书切换延迟', { exact: true });
  await settings.click();
  await seconds.fill('4');
  await gap.fill('4.5');
  await button(page, '保存').click();
  await page.reload();
  await expect(button(page, '下一页')).toBeEnabled();
  await settings.click();
  await expect(seconds).toHaveValue('4');
  await expect(gap).toHaveValue('4.5');
  await settings.click();
  const jump = page.getByLabel('板书目录');
  const id = await jump.locator('option[value^="work-word-sense-"]').first().getAttribute('value');
  await jump.selectOption(id!);
  await button(page, '继续授课').click();
  await expect(page.getByText('限时回答 · 剩余 4 秒')).toBeVisible({ timeout: 9000 });
  await settings.click();
  await seconds.fill('20');
  await button(page, '保存').click();
  await expect(page.getByText('限时回答 · 4 秒')).toBeVisible();
  await expect(page.getByText('助教 · 未收到回答')).toBeVisible({ timeout: 6000 });
  const revealed = Date.now();
  await expect(jump).not.toHaveValue(id!, { timeout: 9000 });
  expect(Date.now() - revealed).toBeGreaterThanOrEqual(4000);
  await expect(page.getByText('限时回答 · 20 秒')).toBeVisible();
  await button(page, '暂停授课').click();
  await settings.click();
  await button(page, '恢复默认').click();
  await page.reload();
  await expect(button(page, '下一页')).toBeEnabled();
  await settings.click();
  await expect(seconds).toHaveValue('');
  await expect(gap).toHaveValue('');
  await expect(page.locator('[data-task]')).toContainText('建议 12 秒');
});

test('timed projection waits for a classroom response before explaining and advancing', async ({
  page,
}) => {
  const wav = localSegment();
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  const voices = page.waitForResponse(
    (r) => r.url().endsWith('/voices') && r.request().method() === 'POST',
  );
  await page.goto(lesson);
  await voices;
  await expect(button(page, '下一页')).toBeEnabled();
  const selector = page.getByLabel('板书目录');
  const item = await selector
    .locator('option[value^="work-word-sense-"]')
    .first()
    .getAttribute('value');
  await selector.selectOption(item!);
  await page.getByLabel('授课方式').selectOption('timed');
  await button(page, '继续授课').click();
  await expect(page.getByText(/全班练习 · 剩余/)).toBeVisible({ timeout: 9000 });
  await expect(page.locator('[data-task] button[data-selected]')).toHaveCount(0);
  await page.getByLabel('我的日语答案').fill('道\nきかい');
  await expect(page.locator('[data-task]').getByText(/参考答案/)).toHaveCount(0);
  await expect(page.locator('[data-task]').getByText(/参考答案/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('助教 · 有正确回答')).toBeVisible();
  await expect(selector).not.toHaveValue(item!, { timeout: 9000 });
  await button(page, '暂停授课').click();
  await page.getByLabel('授课方式').selectOption('solo');
  await selector.selectOption('slide-summary');
  await expect(page.getByText(/个人作答 0\//)).toBeVisible();
});

test('personal vocabulary reveals on the bell while the AI checks an alternative, and resumes the prepared deck', async ({
  page,
}) => {
  const wav = localSegment();
  const spoken: string[] = [];
  await page.route('**/api/pronunciation/local/reference', (r) => {
    const data = r.request().postDataBuffer()!.toString('utf8');
    spoken.push(data.match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '');
    return r.fulfill({ body: wav, contentType: 'audio/wav' });
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reviews = 0;
  await page.route('**/api/japanese-classroom/lecture-ask', async (r) => {
    const data = r.request().postDataJSON();
    if (data.direct) return r.fulfill({ json: { result: { action: 'continue' } } });
    expect(data).toMatchObject({
      judge: true,
      kind: 'word',
      answer: 'マシン',
      teachingMode: 'ja_only',
      classroom: false,
    });
    reviews++;
    await gate;
    await r.fulfill({
      json: {
        result: { verdict: 'correct', noteJa: 'マシンも使えます。', noteZh: '也可使用外来语。' },
      },
    });
  });
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  const toggle = button(page, '实时教学');
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
  const selector = page.getByLabel('板书目录');
  const item = await selector
    .locator('option[value^="work-word-sense-"]')
    .first()
    .getAttribute('value');
  await selector.selectOption(item!);
  const task = page.locator('[data-task]');
  await expect(task).toContainText('填空题');
  await expect(task.locator('button[data-selected]')).toHaveCount(0);
  await button(page, '继续授课').click();
  await expect(page.getByText(/限时回答 · 剩余/)).toBeVisible({ timeout: 9000 });
  await expect(button(page, '语音回答')).toBeEnabled();
  await page.getByLabel('我的日语答案').fill('マシン');
  await expect(task.getByText('参考答案')).toHaveCount(0);
  expect(spoken.join('')).not.toMatch(/機械|きかい|選んで/);
  await expect(task.getByText('参考答案')).toBeVisible({ timeout: 15000 });
  await expect(task.getByText('助教正在核对回答…')).toBeVisible();
  await expect(page.getByLabel('我的日语答案')).toHaveCount(0);
  release();
  await expect(task.getByText('助教 · 回答正确')).toBeVisible();
  await expect(selector).not.toHaveValue(item!, { timeout: 9000 });
  await button(page, '暂停授课').click();
  await selector.selectOption('slide-summary');
  await expect(page.getByText(/个人作答 1\//)).toBeVisible();
  expect(reviews).toBe(1);
});

test('word response freezes when paused, reveals on silence and allows another try without awarding an independent pass', async ({
  page,
}) => {
  const wav = localSegment();
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  const jump = page.getByLabel('板书目录');
  const id = await jump.locator('option[value^="work-word-sense-"]').first().getAttribute('value');
  await jump.selectOption(id!);
  await button(page, '继续授课').click();
  await expect(page.getByText('限时回答 · 剩余 10 秒')).toBeVisible({ timeout: 9000 });
  await button(page, '暂停授课').click();
  await expect(page.getByLabel('我的日语答案')).toBeDisabled();
  await expect(page.locator('[data-task]').getByText('参考答案')).toHaveCount(0);
  await button(page, '继续授课').click();
  await expect(page.getByText(/限时回答 · 剩余 (10|9) 秒/)).toBeVisible();
  await expect(page.getByText('助教 · 未收到回答')).toBeVisible({ timeout: 13000 });
  await button(page, '重新作答（已看过讲解）').click();
  await page.getByLabel('我的日语答案').fill('きかい');
  await button(page, '提交答案').click();
  await expect(page.getByText('助教 · 提示后答对')).toBeVisible();
  await jump.selectOption('slide-summary');
  await expect(page.getByText(/个人作答 1.*无提示答对 0/)).toBeVisible();
});

test('a spoken word stops recording at the deadline and late transcription is graded against the same slide', async ({
  page,
}) => {
  const wav = localSegment();
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const stream = ctx.createMediaStreamDestination();
      const silent = ctx.createConstantSource();
      silent.offset.value = 0;
      silent.connect(stream);
      silent.start();
      return stream.stream;
    };
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let captured = 0;
  await page.route('**/api/transcription', async (r) => {
    captured++;
    await gate;
    await r.fulfill({ json: { text: 'きかいです。' } });
  });
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  const jump = page.getByLabel('板书目录');
  const id = await jump.locator('option[value^="work-word-sense-"]').first().getAttribute('value');
  await jump.selectOption(id!);
  await button(page, '继续授课').click();
  await button(page, '语音回答').click();
  await expect(button(page, '结束录音')).toBeVisible();
  await expect(page.locator('[data-task]').getByText('参考答案')).toBeVisible({ timeout: 15000 });
  await expect.poll(() => captured).toBe(1);
  await expect(jump).toHaveValue(id!);
  release();
  await expect(page.getByText('助教 · 回答正确')).toBeVisible();
  await expect(page.locator('[data-task]')).toContainText('きかいです。');
});

test('AI preparation streams to a real lecture task and the coach uses the submitted response', async ({
  page,
}) => {
  const input = await page.request.post('/api/japanese-classroom/lecture-script', {
    data: { engine: 'local', unitId: 'N4-01', part: 1 },
  });
  const base = (await input.json()).result.course;
  const id = 'variant-0-gr-n4-235';
  const modelTask = {
    ai: true,
    id,
    category: 'connection',
    itemKind: 'grammar',
    itemId: 'gr-n4-235',
    term: 'んです',
    round: 'guided',
    prompt: {
      ja: '飛行機に乗りたい（　）。',
      zh: '工作人员问你为什么来这里。用礼貌体，并明确带出说明背景的语气。',
    },
    accept: ['んです'],
    choices: ['です', 'んです', 'んだ'],
    choiceNotes: [
      {
        choice: 'んだ',
        zh: '有说明语气，但句末是简体，适合和朋友说。',
        ja: '説明ですが、普通体です。',
      },
      {
        choice: 'んです',
        zh: 'たい 直接接说明形式，又以礼貌体结句。',
        ja: '事情を丁寧に説明します。',
      },
      {
        choice: 'です',
        zh: '礼貌地表达愿望，没有明确标出解释背景的语气。',
        ja: '希望を丁寧に述べるだけです。',
      },
    ],
    japaneseChoices: true,
    explanation: 'たい 后面直接接んです。',
  };
  let calls = 0;
  await page.route('**/api/japanese-classroom/lecture-script', async (route) => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ engine: 'ai', stream: true, fullPrep: true, focus: '机场求助' });
    calls++;
    const course = {
      ...base,
      grammar: {
        ...base.grammar,
        points: base.grammar.points.map((p: { id: string }) =>
          p.id !== 'gr-n4-235'
            ? p
            : {
                ...p,
                comparisons: [
                  {
                    left: { ja: '明日は休みです。', zh: '直接告诉对方明天放假。', focus: 'です' },
                    right: {
                      ja: '明日は休みなんです。',
                      zh: '把放假当作说明情况的背景。',
                      focus: 'なんです',
                    },
                    differenceZh: '名词作谓语，说明时要保留「な」。',
                    differenceJa: '名詞には「な」が必要です。',
                  },
                ],
              },
        ),
      },
      aiEnhanced: true,
      program: {
        version: 2,
        review: { approved: 1, rewritten: 0, omitted: 0, pairs: 1 },
        groups: [{ label: '语法与复测', planned: 2, accepted: 1 }],
        tasks: { [id]: modelTask },
        retries: {},
      },
    };
    await route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        JSON.stringify({ progress: '检查新题' }) +
        '\n' +
        JSON.stringify({ result: { course, notice: '本讲已备好。' } }) +
        '\n',
    });
  });
  const received: string[] = [];
  await page.route('**/api/japanese-classroom/lecture-ask', async (route) => {
    const body = route.request().postDataJSON();
    if (body.direct) {
      expect(body.current).toMatchObject({ answer: 'です', mark: 'wrong' });
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    expect(body.review).toBe(true);
    expect(body.teachingMode).toBe('ja_only');
    received.push(body.answer);
    await route.fulfill({
      json: {
        result: {
          responseJa: 'まず、したいことを言いましょう。',
          responseZh: '先说想做什么，再解释困难。',
          exampleJa: '飛行機に乗りたいんです。',
          exampleZh: '我想坐飞机。',
          nextZh: '说明几点出发。',
          nextJa: '何時ですか。',
        },
      },
    });
  });
  await page.goto(lesson);
  await button(page, 'AI 整课备课').click();
  await page.getByPlaceholder(/例如，改成机场/).fill('机场求助');
  await button(page, '生成 AI 课程').click();
  await button(page, '进入本讲').click();
  await page.getByLabel('板书目录').selectOption('compare-gr-n4-235-0');
  await expect(page.locator('mark')).toHaveCount(2);
  await expect(page.getByText(/说明时要保留/)).toBeVisible();
  await page.getByLabel('板书目录').selectOption('work-' + id);
  await expect(page.getByText(modelTask.prompt.zh, { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: '逐项讲评' })).toHaveCount(0);
  await page.locator('[data-task] [data-selected]').first().click();
  await button(page, '提交答案').click();
  await expect(page.getByRole('list', { name: '逐项讲评' })).toHaveCount(0);
  await page.getByText('查看各选项的区别').click();
  const rows = page.getByRole('list', { name: '逐项讲评' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('礼貌地表达愿望');
  await expect(rows.nth(0)).toContainText('你的选择');
  await expect(rows.nth(1)).toContainText('符合题意');
  await expect(rows.nth(2)).toContainText('简体');
  expect(received).toHaveLength(0);
  await expect(button(page, '实时教学')).toContainText('暂用原课');
  await button(page, 'AI 点评并追问').click();
  await expect(page.getByLabel('まず、したいことを言いましょう。', { exact: true })).toBeVisible();
  await expect(page.getByText('先说想做什么，再解释困难。')).toBeVisible();
  await page.getByLabel('追问作答').fill('七時です。');
  await button(page, '检查新回答并继续追问').click();
  await expect(page.getByText('AI 讲评 · 第 2 次')).toBeVisible();
  expect(received).toEqual(['です', '七時です。']);
  expect(calls).toBe(1);
});

test('reference supports reading aids, independent speech and optional single-sentence explanation', async ({
  page,
}) => {
  const wav = localSegment();
  const sounds: string[] = [];
  const languages: string[] = [];
  const modes: string[] = [];
  await page.route('**/api/pronunciation/local/reference', (r) => {
    languages.push(
      r
        .request()
        .postDataBuffer()
        ?.toString('utf8')
        .match(/name="language"\r\n\r\n([^\r]+)/)?.[1] ?? '',
    );
    sounds.push(
      r
        .request()
        .postDataBuffer()
        ?.toString('utf8')
        .match(/name="referenceText"\r\n\r\n([^\r]+)/)?.[1] ?? '',
    );
    return r.fulfill({ body: wav, contentType: 'audio/wav' });
  });
  await page.route('**/api/japanese-classroom/ja-kana', (r) => {
    const t = r.request().postDataJSON().text as string;
    const tokens = t
      .split(/(機械|動)/u)
      .filter(Boolean)
      .map((text) => ({
        text,
        kana: text === '機械' ? 'きかい' : text === '動' ? 'うご' : undefined,
      }));
    return r.fulfill({ json: { tokens } });
  });
  let count = 0;
  await page.route('**/api/japanese-classroom/lecture-ask', (r) => {
    const data = r.request().postDataJSON();
    expect(data.explainReference).toBe(true);
    modes.push(data.teachingMode);
    expect(data.sentence).toBe('この機械が動かないんです。');
    expect(data.answer).toBeUndefined();
    count++;
    return r.fulfill({
      json: {
        result: {
          translation: '这台机器不动了。',
          kana: 'このきかいがうごかないんです。',
          chunks: [
            { ja: 'この機械が', noteJa: 'どの機械かを示します。', zh: '指出出问题的机器。' },
            {
              ja: '動かないんです',
              noteJa: '動かない理由を伝えます。',
              zh: '否定普通形接说明语气。',
            },
          ],
          pointZh: '句尾带出背景。',
          pointJa: '事情を説明します。',
          variation: {
            ja: 'この時計が動かないんです。',
            noteJa: '時計に変えました。',
            zh: '把机器换成钟表。',
          },
        },
      },
    });
  });
  const voices = page.waitForResponse(
    (r) => r.url().endsWith('/voices') && r.request().method() === 'POST',
  );
  await page.goto(lesson);
  await voices;
  const jump = page.getByLabel('板书目录');
  await expect(button(page, '下一页')).toBeEnabled();
  const id = 'work-talk-0-gr-n4-235';
  await jump.selectOption(id);
  const feedback = page.locator('[data-task] [role=status]');
  await expect(feedback).toHaveCount(0);
  await button(page, '已口述，对照示范').click();
  await expect(feedback.locator('rt').filter({ hasText: 'きかい' }).first()).toBeVisible();
  await button(page, '假名').click();
  await expect(feedback.locator('rt')).toHaveCount(0);
  await button(page, '假名').click();
  await button(page, '听示范').click();
  await expect.poll(() => sounds.join('')).toContain('この機械が動かないんです');
  await expect(button(page, '听示范')).toBeVisible();
  await expect(jump).toHaveValue(id);
  expect(count).toBe(0);
  await button(page, '课堂设置').click();
  await expect(button(page, '全日语授课')).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('显示中文对照').uncheck();
  await page.keyboard.press('Escape');
  await button(page, 'AI 深入讲解').click();
  await expect(feedback.getByLabel('事情を説明します。', { exact: true })).toBeVisible();
  await expect(feedback.getByLabel('どの機械かを示します。', { exact: true })).toBeVisible();
  await expect(feedback.getByText('指出出问题的机器。')).toHaveCount(0);
  await expect(button(page, '听中文讲解')).toHaveCount(0);
  await button(page, '听日语讲解').click();
  await expect.poll(() => sounds.join('')).toContain('事情を説明');
  await expect(button(page, '听日语讲解')).toBeVisible();
  await button(page, '听拆解').click();
  await expect.poll(() => sounds.join('')).toContain('時計に変えました');
  await expect(button(page, '听拆解')).toBeVisible({ timeout: 15000 });
  expect([...new Set(languages)]).toEqual(['ja']);
  await button(page, '课堂设置').click();
  await page.getByLabel('显示中文对照').check();
  await page.keyboard.press('Escape');
  await expect(feedback.getByText('指出出问题的机器。')).toBeVisible();
  await button(page, '听拆解').click();
  await expect(button(page, '停止播放')).toBeVisible();
  await button(page, '停止播放').click();
  expect(languages).not.toContain('zh');
  await button(page, '课堂设置').click();
  await button(page, '中日双语').click();
  await page.keyboard.press('Escape');
  await button(page, 'AI 深入讲解').click();
  await expect(feedback.getByText('把机器换成钟表。')).toBeVisible();
  await button(page, '听拆解').click();
  await expect.poll(() => sounds.join('')).toContain('指出出问题');
  expect(languages).toContain('zh');
  await button(page, '停止播放').click();
  await button(page, '课堂设置').click();
  await button(page, '全日语授课').click();
  await page.keyboard.press('Escape');
  await expect(feedback.getByLabel('事情を説明します。', { exact: true })).toBeVisible();
  expect(modes).toEqual(['ja_only', 'bilingual']);
  await expect(jump).toHaveValue(id);
  await button(page, '能独立表达').click();
  await expect(feedback.getByText('已自评')).toBeVisible();
  expect(count).toBe(2);
});

test('fullscreen pins captions while tall boards scroll, during speech and after pausing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const wav = localSegment();
  await page.route('**/api/pronunciation/local/reference', (r) =>
    r.fulfill({ body: wav, contentType: 'audio/wav' }),
  );
  const voices = page.waitForResponse(
    (r) => r.url().endsWith('/voices') && r.request().method() === 'POST',
  );
  await page.goto(lesson);
  await voices;
  await expect(button(page, '全屏')).toBeEnabled();
  await page.getByLabel('板书目录').selectOption('slide-grammar-gr-n4-235');
  await button(page, '全屏').click();
  await expect(button(page, '退出全屏')).toBeVisible();
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  const board = page.getByRole('region', { name: '课堂板书' });
  const caption = page.getByRole('status', { name: '课堂字幕' });
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  const checkLayout = async () => {
    const b = await board.boundingBox();
    const c = await caption.boundingBox();
    expect(b!.y + b!.height).toBeLessThanOrEqual(c!.y);
    expect(
      await caption.evaluate((el) =>
        Math.round(el.closest('footer')!.getBoundingClientRect().bottom),
      ),
    ).toEqual(720);
    expect(await page.evaluate(() => document.fullscreenElement?.scrollTop)).toBe(0);
  };
  await checkLayout();
  await board.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => board.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await checkLayout();
  await button(page, '继续授课').click();
  await expect(caption).toContainText('接续方式', { timeout: 10000 });
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  await board.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(board.locator('[data-focused="true"]').first()).toBeInViewport({
    ratio: 0.95,
    timeout: 10000,
  });
  await expect.poll(() => board.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  await button(page, '暂停授课').click();
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  await checkLayout();
  await button(page, '下一页').click();
  await expect.poll(() => board.evaluate((el) => el.scrollTop)).toBe(0);
  await checkLayout();
  await button(page, '退出全屏').click();
  await expect(button(page, '全屏')).toBeVisible();
});

test('fallback projection on short screens keeps subtitles below expanded answer details', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = async () => {
      throw new Error('not available');
    };
  });
  await page.goto(lesson);
  await expect(button(page, '下一页')).toBeEnabled();
  await page.getByLabel('板书目录').selectOption('work-talk-0-gr-n4-235');
  await button(page, '全屏').click();
  await expect(button(page, '退出宽屏')).toBeVisible();
  await button(page, '已口述，对照示范').click();
  await page.getByText('句子拆解与用法', { exact: true }).click();
  const board = page.getByRole('region', { name: '课堂板书' });
  const caption = page.getByRole('status', { name: '课堂字幕' });
  await board.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(button(page, '能独立表达')).toBeInViewport();
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  expect(await board.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(caption).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(button(page, '全屏')).toBeVisible();
});
