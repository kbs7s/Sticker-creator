// @ts-check
const { test, expect } = require('@playwright/test');

const URL = 'kids-quiz/';

async function fresh(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await expect(page.locator('.lesson-card').first()).toBeVisible();
  return errors;
}

/** Answer the gate's multiplication from the text on screen. */
async function unlockParent(page) {
  await page.locator('[data-parent]').click();
  const q = await page.locator('.gate-q').textContent();
  const [a, b] = q.match(/\d+/g).map(Number);
  await page.locator(`.gate-answers [data-v="${a * b}"]`).click();
  await expect(page.locator('.tabs')).toBeVisible();
}

test('child plays a sample lesson to the end @phone', async ({ page }) => {
  const errors = await fresh(page);
  await expect(page.locator('.lesson-card')).toHaveCount(3);
  await page.locator('.lesson-card', { hasText: 'عالم الحيوان' }).click();
  await expect(page.locator('.qtext')).toContainText('يعيش معنا في البيت');

  // A wrong answer shakes and is faded; the right one moves on.
  await page.locator('.opt', { hasText: 'أسد' }).click();
  await expect(page.locator('.opt', { hasText: 'أسد' })).toHaveClass(/wrong|faded/);
  await page.locator('.opt', { hasText: 'قطة' }).click();
  await expect(page.locator('.opt', { hasText: 'قطة' })).toHaveClass(/correct/);

  const answers = ['فراشة', 'أسد', 'نحلة', 'دلفين'];
  for (const a of answers) {
    await expect(page.locator('.opt.correct')).toHaveCount(0, { timeout: 4000 });
    await page.locator('.opt', { hasText: a }).click();
  }
  await expect(page.locator('.done h2')).toBeVisible({ timeout: 4000 });
  await expect(page.locator('.done .stars .off')).toHaveCount(1); // one mistake in 5 questions = 2 stars
  await page.locator('[data-home]').click();
  await expect(page.locator('.star-count')).toContainText('٢');
  expect(errors).toEqual([]);
});

test('parent adds a lesson with a question, child plays it, data survives reload', async ({ page }) => {
  const errors = await fresh(page);
  await unlockParent(page);
  await page.locator('[data-new]').click();
  await page.locator('#lt').fill('لون السماء');
  await page.locator('[data-addq]').click();
  await page.locator('#qt').fill('أي من هذه لونه *أزرق*؟');

  const pick = async (n, search) => {
    await page.locator('.opt-edit').nth(n).locator('[data-pic]').click();
    await page.locator('[data-search]').fill(search);
    await page.locator('.pic-grid [data-pid]').first().click();
  };
  await pick(0, 'أزرق');
  await pick(1, 'أحمر');
  await page.locator('.opt-edit').nth(0).locator('[data-ok]').click();
  // Options 3 and 4 have no picture: they are left out of the game.
  await expect(page.locator('#pv .opt')).toHaveCount(2);
  await expect(page.locator('#pv .badge.bad')).toHaveCount(0);
  await expect(page.locator('.opt-edit').nth(0).locator('[data-label]')).toHaveValue('أزرق');

  await page.waitForTimeout(500); // autosave
  await page.goto(URL + '#/');
  await page.reload();
  await page.locator('.lesson-card', { hasText: 'لون السماء' }).click();
  await expect(page.locator('.qtext mark')).toHaveText('أزرق');
  await expect(page.locator('.opt')).toHaveCount(2);
  await page.locator('.opt', { hasText: 'أزرق' }).click();
  await expect(page.locator('.done')).toBeVisible({ timeout: 4000 });
  await expect(page.locator('.done .stars .off')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('parental gate keeps the child out on a wrong answer', async ({ page }) => {
  await fresh(page);
  await page.locator('[data-parent]').click();
  const q = await page.locator('.gate-q').textContent();
  const [a, b] = q.match(/\d+/g).map(Number);
  const wrong = page.locator('.gate-answers button').filter({ hasNotText: new RegExp(`^${a * b}$`) }).first();
  await wrong.click();
  await expect(page.locator('.tabs')).toHaveCount(0);
  await expect(page.locator('.lesson-card').first()).toBeVisible();
});

test('photo upload, backup export and import', async ({ page }) => {
  await fresh(page);
  await unlockParent(page);
  await page.locator('.item', { hasText: 'طعام وألوان' }).locator('[data-open]').click();
  await page.locator('.item[data-q]').first().locator('[data-open]').click();
  await page.locator('.opt-edit').nth(0).locator('[data-pic]').click();
  // 1x1 red PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  await page.locator('[data-file]').nth(1).setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.opt-edit').nth(0).locator('img.pic')).toHaveAttribute('src', /^blob:/);

  await page.locator('[data-back2]').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-export]').click()]);
  const path = await dl.path();
  const data = JSON.parse(require('fs').readFileSync(path, 'utf8'));
  expect(data.app).toBe('kids-quiz');
  expect(data.lessons).toHaveLength(1);
  expect(Object.keys(data.blobs)).toHaveLength(1);

  await page.locator('[data-back]').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-import]').click()]);
  await chooser.setFiles(path);
  await expect(page.locator('.item[data-id]')).toHaveCount(4);
});

test('works offline once loaded', async ({ page, context }) => {
  await fresh(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.lesson-card').first()).toBeVisible();
  await page.locator('.lesson-card').first().click();
  await expect(page.locator('.opt .pic svg').first()).toBeVisible();
});
