import { expect, test, type Page, type TestInfo } from '@playwright/test';

const iframeApiMock = `
(() => {
  class Player {
    constructor(_element, options) { this.options = options; this.time = 6.5; queueMicrotask(() => options.events.onReady()); }
    cueVideoById() {}
    addEventListener(event, listener) { this.options.events[event] = window[listener]; }
    removeEventListener(event) { this.options.events[event] = () => {}; }
    playVideo() { queueMicrotask(() => this.options.events.onStateChange({ data: 1 })); }
    loadVideoById() { queueMicrotask(() => this.options.events.onStateChange({ data: 1 })); }
    pauseVideo() {}
    seekTo(seconds) { this.time = seconds; }
    getCurrentTime() { return this.time; }
    destroy() {}
  }
  window.YT = { Player, PlayerState: { ENDED: 0, PLAYING: 1 } };
  window.onYouTubeIframeAPIReady?.();
})();
`;

async function login(page: Page, baseURL: string | undefined): Promise<void> {
  await page.goto(`${baseURL}/admin/login`);
  await page.getByLabel('E-mail').fill('admin@example.test');
  await page.getByLabel('Heslo').fill('LocalQuiz123!');
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await expect(page).toHaveURL(/\/admin$/u);
}

async function discardBySelectingRoot(page: Page): Promise<void> {
  await page.getByLabel('Další akce kvízu', { exact: true }).click();
  await page.getByRole('button', { name: 'Zahodit změny…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Máte neuložené změny.' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Pokračovat bez uložení' }).click();
  await page.getByRole('button', { name: 'Název a nastavení kvízu' }).click();
  await expect(page.getByRole('heading', { name: 'Základní údaje' })).toBeVisible();
}

test('round-first editor supports semantic editing and responsive panel navigation', async ({ browser, baseURL }, testInfo: TestInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await context.route('https://www.youtube.com/iframe_api', route => route.fulfill({ contentType: 'application/javascript', body: iframeApiMock }));
  const page = await context.newPage();
  await login(page, baseURL);
  await page.goto(`${baseURL}/admin/quizzes/round-first-editor-browser-e2e`);
  await page.getByRole('link', { name: 'Otevřít editor' }).click();
  await expect(page).toHaveURL(/\/admin\/quizzes\/round-first-editor-browser-e2e\/edit$/u);

  await expect(page.locator('.round-first-editor')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Základní údaje' })).toBeVisible();
  const outline = page.getByRole('complementary', { name: 'Osnova kvízu' });
  await expect(outline).toContainText('Úvod kola');
  await expect(outline).toContainText('Program');
  await outline.locator('.outline-insert').first().click();
  const picker = page.getByRole('dialog', { name: 'Přidat do osnovy' });
  for (const name of ['Úvodní obrazovka', 'Harmonogram', 'Pravidla']) await expect(picker.getByRole('button', { name })).toBeVisible();
  await picker.getByRole('button', { name: 'Zrušit' }).click();
  const questions = outline.locator('.outline-question');
  const selectQuestion = (hasText: string) => questions.filter({ hasText }).first().click();
  const initialQuestionCount = await questions.count();
  expect(initialQuestionCount).toBeGreaterThanOrEqual(5);
  await expect(questions.first()).not.toContainText(/slide|position|roundheader/iu);
  await testInfo.attach('round-editor-1280x720', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

  await selectQuestion('Výběr z možností');
  await expect(page.locator('.content-form-heading')).toContainText('Výběr z možností');
  await page.getByRole('textbox', { name: 'Možnost A', exact: true }).fill('Upravená syntetická možnost');
  await expect(page.getByText('Neuložené změny')).toBeVisible();
  await discardBySelectingRoot(page);

  await selectQuestion('Obrázek');
  await page.getByLabel('Otázka *').fill('Lokální obrázkové zadání');
  await expect(page.locator('.round-editor-preview')).toContainText('Lokální obrázkové zadání');
  await discardBySelectingRoot(page);

  await selectQuestion('Audio');
  await page.getByLabel('Začátek ukázky *').fill('00:00');
  await page.getByLabel('Konec ukázky *').fill('00:12.5');
  await expect(page.locator('.clip-duration')).toContainText('0:12.5');
  await page.getByRole('button', { name: 'Načíst' }).click();
  await page.getByRole('button', { name: 'Použít aktuální čas jako začátek' }).click();
  await expect(page.getByLabel('Začátek ukázky *')).toHaveValue('0:06.5');
  await page.getByLabel('Konec ukázky *').fill('neplatný čas');
  await page.getByRole('button', { name: 'Uložit vše', exact: true }).click();
  await expect(page.getByText(/Před uložením opravte označené údaje/u)).toBeVisible();
  await discardBySelectingRoot(page);

  await selectQuestion('Video');
  await page.getByLabel('Otázka *').fill('Lokální video zadání');
  await expect(page.getByRole('button', { name: 'Přehrát ukázku' })).toBeVisible();
  await discardBySelectingRoot(page);

  await selectQuestion('Pravda / Lež');
  await expect(page.locator('.content-form-heading')).toContainText('Legacy: Pravda / Lež');
  await expect(page.getByText('Starší typ Pravda / Lež')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Pravda' })).toBeVisible();

  await page.locator('.outline-round').first().locator('.outline-insert').last().click();
  await picker.getByRole('button', { name: 'Volná odpověď' }).click();
  await page.getByLabel('Otázka *').fill('Nová syntetická volná otázka');
  await page.getByLabel('Správná odpověď *').fill('Nová syntetická odpověď');
  await expect(page.locator('.round-editor-preview')).toContainText('Nová syntetická volná otázka');
  await expect(page.locator('.outline-question.selected')).toContainText('Nová syntetická volná otázka');
  await expect(questions).toHaveCount(initialQuestionCount + 1);
  await page.getByRole('button', { name: 'Uložit vše', exact: true }).click();
  await expect(page.locator('.save-state')).toHaveText('Uloženo', { timeout: 15_000 });
  await expect(page.locator('.content-form-heading')).toContainText('Volná odpověď');

  const actions = page.locator('.question-actions');
  const more = page.getByText('Duplikovat nebo přesunout otázku', { exact: true });
  await more.click();
  await actions.getByRole('button', { name: 'Duplikovat', exact: true }).click();
  await expect(questions).toHaveCount(initialQuestionCount + 2, { timeout: 15_000 });
  if (!await actions.isVisible()) await more.click();
  const position = await questions.evaluateAll(items => items.findIndex(item => item.classList.contains('selected')));
  expect(position).toBeGreaterThan(0);
  await actions.getByRole('button', { name: 'Posunout nahoru' }).click();
  await expect(questions.nth(position - 1)).toHaveClass(/selected/u, { timeout: 15_000 });
  await expect(page.locator('.save-state')).toHaveText('Uloženo', { timeout: 15_000 });

  await page.getByLabel('Otázka *').fill('Rozepsaná změna před navigací');
  await expect(page.getByText('Neuložené změny', { exact: true })).toBeVisible();
  await page.evaluate(() => history.back());
  const backDialog = page.getByRole('dialog', { name: 'Máte neuložené změny.' });
  await expect(backDialog).toBeVisible();
  await expect(backDialog.getByRole('button', { name: 'Zrušit' })).toBeFocused();
  await backDialog.getByRole('button', { name: 'Zrušit' }).click();
  await expect(page).toHaveURL(/\/edit$/u);
  await discardBySelectingRoot(page);

  await page.getByRole('button', { name: 'Rekapitulace' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Rekapitulace' })).toBeVisible();
  await expect(page.getByText('Původní nastavení zůstává zachované.')).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.getByRole('navigation', { name: 'Část editoru' })).toBeVisible();
  await page.getByRole('button', { name: 'Náhled', exact: true }).click();
  await expect(page.locator('.round-editor-preview')).toBeVisible();
  await testInfo.attach('round-editor-1024x768', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Struktura', exact: true }).click();
  await expect(outline).toBeVisible();
  await page.getByRole('button', { name: 'Obsah', exact: true }).click();
  await expect(page.locator('.round-editor-content')).toBeVisible();
  await page.getByRole('button', { name: 'Náhled', exact: true }).click();
  await expect(page.locator('.round-editor-preview')).toBeVisible();
  const mobileTargets = await page.locator('.editor-panel-tabs button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
  expect(mobileTargets.every((height) => height >= 44)).toBe(true);
  await testInfo.attach('round-editor-390x844', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

  await context.close();
});
