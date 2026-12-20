// @ts-check
const { test, expect } = require('@playwright/test');

const URL = 'kids-quiz/';

async function fresh(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await expect(page.locator('.lesson-card[data-id]').first()).toBeVisible();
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
  await expect(page.locator('.lesson-card[data-id]')).toHaveCount(33);
  await expect(page.locator('.lesson-card[data-game]')).toHaveCount(10);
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
  await expect(page.locator('.item[data-id]')).toHaveCount(34);
});

test('works offline once loaded', async ({ page, context }) => {
  await fresh(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.lesson-card').first()).toBeVisible();
  await page.locator('.lesson-card[data-id]').first().click();
  await expect(page.locator('.opt .pic svg').first()).toBeVisible();
});

/** Play a picture game to the end by trying pictures until the right ones light up. */
async function solveRound(page) {
  for (let guard = 0; guard < 60; guard++) {
    if (await page.locator('.done').count()) return;
    const free = page.locator('.opt:not(.correct):not(.faded)');
    if (!(await free.count())) { await page.waitForTimeout(150); continue; }
    const before = await page.locator('.qnum').textContent().catch(() => '');
    await free.first().click();
    await page.waitForTimeout(80);
    // After the last right answer the next question appears after a short pause.
    if (await page.locator('.opt.faded').count() && !(await page.locator('.opt:not(.correct):not(.faded)').count())) {
      await page.waitForFunction((b) => !document.querySelector('.qnum') || document.querySelector('.qnum').textContent !== b || document.querySelector('.done'), before, { timeout: 4000 });
    }
  }
  throw new Error('game did not finish');
}

for (const id of ['find', 'count', 'colors', 'shapes', 'shadow', 'size', 'odd', 'collect']) {
  test(`built-in game "${id}" plays to the end @phone`, async ({ page }) => {
    const errors = await fresh(page);
    await page.locator(`[data-game="${id}"]`).click();
    if (id === 'find') await page.locator('[data-topic="0"]').click();
    await expect(page.locator('.opt').first()).toBeVisible();
    // Age-3 level: three pictures (counting always shows numbers 1-3; collecting shows 6).
    const n = await page.locator('.opt').count();
    expect(id === 'collect' ? n === 6 : n === 3).toBeTruthy();
    await solveRound(page);
    await expect(page.locator('.done h2')).toBeVisible();
    await page.locator('[data-home]').click();
    await expect(page.locator(`[data-game="${id}"] .stars .off`)).not.toHaveCount(3);
    expect(errors).toEqual([]);
  });
}

test('memory game: matching all pairs wins @phone', async ({ page }) => {
  const errors = await fresh(page);
  await page.locator('[data-game="memory"]').click();
  const cards = page.locator('.mem-card');
  await expect(cards).toHaveCount(8);
  const pics = await cards.evaluateAll((els) => els.map((e) => e.dataset.p));
  const done = new Set();
  for (let i = 0; i < pics.length; i++) {
    if (done.has(i)) continue;
    const j = pics.findIndex((p, k) => k !== i && p === pics[i]);
    await cards.nth(i).click(); await cards.nth(j).click();
    done.add(i); done.add(j);
    await page.waitForTimeout(350);
  }
  await expect(page.locator('.done .stars .off')).toHaveCount(0, { timeout: 5000 });
  expect(errors).toEqual([]);
});

test('word cards move forward and back', async ({ page }) => {
  await fresh(page);
  await page.locator('[data-game="learn"]').click();
  const first = await page.locator('.learn-name').textContent();
  await page.locator('[data-next]').click();
  await expect(page.locator('.learn-name')).not.toHaveText(first);
  await page.locator('[data-prev]').click();
  await expect(page.locator('.learn-name')).toHaveText(first);
  await page.locator('.chips [data-cat="3"]').click();
  await expect(page.locator('.learn-name')).toHaveText('تفاحة');
});

test('difficulty setting changes the number of pictures', async ({ page }) => {
  await fresh(page);
  await unlockParent(page);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('#lv').selectOption('2');
  await page.locator('[data-exit]').click();
  await page.locator('[data-game="find"]').click();
  await page.locator('[data-topic="0"]').click();
  await expect(page.locator('.opt')).toHaveCount(2);
});

test('a device from the first version gets the new lessons once, without duplicates', async ({ page }) => {
  await page.goto(URL);
  await expect(page.locator('.lesson-card[data-id]').first()).toBeVisible();
  // Turn the saved state into what the first version stored: three lessons, no "seeded" list.
  await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('kids-quiz', 1);
    r.onsuccess = () => {
      const t = r.result.transaction('kv', 'readwrite'), st = t.objectStore('kv');
      st.get('state').onsuccess = (e) => {
        const s = e.target.result;
        s.lessons = s.lessons.slice(0, 3).map((l) => { delete l.key; return l; });
        delete s.seeded;
        st.put(s, 'state');
      };
      t.oncomplete = res;
    };
  }));
  await page.reload();
  await expect(page.locator('.lesson-card[data-id]')).toHaveCount(33);
  await page.reload();
  await expect(page.locator('.lesson-card[data-id]')).toHaveCount(33);
});

test('find game by topic: every question of "my body" uses body pictures', async ({ page }) => {
  const errors = await fresh(page);
  await page.locator('[data-game="find"]').click();
  await expect(page.locator('[data-topic]')).toHaveCount(16);
  await page.locator('[data-topic]', { hasText: 'جسمي' }).click();
  const body = ['عين', 'أذن', 'أنف', 'فم', 'سن', 'لسان', 'يد', 'قدم', 'ساق', 'ذراع', 'دماغ', 'إصبع', 'عينان', 'عظمة', 'القلب', 'الرئتان', 'وجه', 'آثار أقدام'];
  const labels = await page.locator('.opt').evaluateAll((els) => els.map((e) => e.querySelector('.pic').getAttribute('aria-label')));
  expect(labels.every((l) => body.includes(l))).toBeTruthy();
  await solveRound(page);
  await expect(page.locator('.done')).toBeVisible();
  expect(errors).toEqual([]);
});

test('lesson questions can show a picture: colors and counting', async ({ page }) => {
  const errors = await fresh(page);
  await page.locator('.lesson-card[data-id]', { hasText: 'ما لونه؟' }).click();
  await expect(page.locator('.qshow .pic')).toHaveCount(1);
  await expect(page.locator('.qtext mark')).toHaveText('الموزة');
  await page.locator('.opt', { hasText: 'أصفر' }).click();
  await expect(page.locator('.opt.correct')).toHaveCount(1);
  await page.goto(URL + '#/');
  await page.locator('.lesson-card[data-id]', { hasText: 'الأرقام والعدّ' }).click();
  await expect(page.locator('.qshow .pic-wrap')).toHaveCount(1);
  await page.locator('.opt', { hasText: 'واحد' }).click();
  await expect(page.locator('.qshow .pic-wrap')).toHaveCount(2, { timeout: 4000 });
  expect(errors).toEqual([]);
});

test('parent adds a picture inside a question', async ({ page }) => {
  await fresh(page);
  await unlockParent(page);
  await page.locator('.item', { hasText: 'عالم الحيوان' }).locator('[data-open]').click();
  await page.locator('.item[data-q]').first().locator('[data-open]').click();
  await page.locator('[data-qpic]').click();
  await page.locator('[data-search]').fill('بيت');
  await page.locator('[data-search]').fill('قطة');
  await page.locator('.pic-grid [data-pid]').first().click();
  await page.locator('[data-qcount]').selectOption('3');
  await expect(page.locator('#pv .qshow .pic-wrap')).toHaveCount(3);
});

test('"where is" lessons hide the picture names, counting keeps 1-2-3 order', async ({ page }) => {
  await fresh(page);
  await page.locator('.lesson-card[data-id]', { hasText: 'الأشكال' }).first().click();
  await expect(page.locator('.opt.no-label')).toHaveCount(3);
  await page.goto(URL + '#/');
  await page.locator('.lesson-card[data-id]', { hasText: 'الأرقام والعدّ' }).click();
  await expect(page.locator('.opt')).toHaveText(['واحد', 'اثنان', 'ثلاثة'].map((t) => new RegExp(t)));
});
