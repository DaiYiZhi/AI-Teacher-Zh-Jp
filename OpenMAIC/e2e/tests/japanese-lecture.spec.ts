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
