import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('homepage and standalone pricing use the Neuraldocx brand palette', async ({ page }) => {
  const brand = 'rgb(163, 50, 69)';
  await page.goto('/');
  await expect(page.locator('#product h1 span')).toHaveCSS('color', brand);
  await expect(page.locator('#product .hz-button--primary')).toHaveCSS('background-color', brand);
  await expect(page.locator('[data-landing-navbar] .hz-button--primary:visible')).toHaveCSS('background-color', brand);
  await expect(page.locator('#solutions')).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  const selection = page.locator('.ndx-evidence-selection');
  await expect(selection).toHaveCSS('box-shadow', /rgb\(163, 50, 69\)/);

  for (const path of ['/', '/pricing']) {
    await page.goto(path);
    await expect(page.locator('[data-plan="pro"]')).toHaveCSS('border-color', brand);
    await expect(page.locator('[data-plan="pro"] .hz-button--primary')).toHaveCSS('background-color', brand);
    await expect(page.locator('[data-plan="enterprise"]')).toHaveCSS('background-color', 'rgb(250, 250, 250)');
  }
});

for (const width of [1440, 768, 390, 320]) {
  test(`homepage controls and layout are usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem('neuraldocx_trial_modal_dismissed_until', String(Date.now() + 60_000));
    });
    await page.goto('/');
    const hero = page.locator('#product');
    await expect(hero.getByRole('heading', { name: 'EU AI Act documentation, ready for review.' })).toBeVisible();
    await expect(hero.getByRole('link', { name: 'Start the classification questionnaire' })).toHaveAttribute('href', '/eu-ai-act-checker?source=hero');
    const example = page.getByRole('region', { name: 'Loan approval evidence' });
    const pdf = example.getByRole('region', { name: 'Loan approval PDF preview' });
    await expect(page.locator('#solutions')).toHaveCSS('border-top-width', '0px');
    await expect(page.locator('#solutions')).toHaveCSS('border-bottom-width', '0px');
    await expect(page.locator('#solutions video')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Watch walkthrough' })).toHaveCount(0);
    await expect(pdf.getByRole('img')).toHaveCount(2);
    const toolbar = example.locator('figcaption');
    await expect(toolbar).toBeVisible();
    expect(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const toolbarText = toolbar.locator('span:visible, a:visible');
    for (const label of await toolbarText.all()) {
      expect(await label.evaluate(el => el.getBoundingClientRect().height <= 44)).toBe(true);
    }
    await example.getByRole('group').getByRole('button', { name: /Risk controls/ }).click();
    const passage = pdf.getByRole('button', { name: 'Show Risk controls in the review' });
    await expect(passage).toHaveAttribute('aria-pressed', 'true');
    await expect(passage).toBeInViewport({ ratio: 0.95 });
    await expect(example.getByRole('link', { name: /Open PDF/ })).toHaveAttribute('href', '/examples/loan-approval-review.pdf#page=2');
    await example.getByRole('button', { name: 'Previous section' }).click();
    await expect(pdf.getByRole('button', { name: 'Show Human oversight in the review' })).toHaveAttribute('aria-pressed', 'true');
    const closingTitle = page.getByRole('heading', { name: /Turn AI-system answers/ });
    expect(await closingTitle.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const faq = page.getByRole('region', { name: 'Questions?' });
    await expect(faq).toBeVisible();
    const questions = faq.locator('button[aria-controls]');
    await expect(questions).toHaveCount(3);
    await expect(questions.first()).toHaveAttribute('aria-expanded', 'true');
    await expect(questions.first().locator('..')).toHaveCSS('border-radius', '25.6px');
    await questions.first().click();
    await expect(questions.first()).toHaveAttribute('aria-expanded', 'false');
    await questions.first().focus();
    await page.keyboard.press('Enter');
    await expect(questions.first()).toHaveAttribute('aria-expanded', 'true');
    await faq.getByRole('button', { name: 'More questions' }).click();
    await expect(questions).toHaveCount(15);
    await faq.getByRole('button', { name: 'Show fewer' }).click();
    await expect(questions).toHaveCount(3);
    const pricing = page.locator('#pricing');
    const trial = pricing.getByRole('article', { name: 'Trial' });
    await expect(trial.getByText('EU AI Act questionnaire')).toBeVisible();
    await expect(trial.getByRole('link')).toHaveAttribute('href', '/eu-ai-act-checker?source=pricing_starter');
    await expect(pricing.getByRole('article', { name: 'Pro workspace' })).toContainText('€1,490 per year');
    await expect(pricing.getByRole('article', { name: 'Done-for-you' })).toContainText('From €5,000');
    await expect(pricing.getByRole('article', { name: 'Enterprise' })).toContainText('Custom pricing');
    const buttons = await pricing.locator('article > a').evaluateAll(links =>
      links.map(link => Math.round(link.getBoundingClientRect().top)),
    );
    if (width > 1150) {
      expect(new Set(buttons).size).toBe(1);
    } else if (width > 640) {
      expect(buttons[0]).toBe(buttons[1]);
      expect(buttons[2]).toBe(buttons[3]);
      expect(buttons[1]).toBeLessThan(buttons[2]);
    } else {
      expect(buttons).toEqual([...buttons].sort((a, b) => a - b));
      expect(new Set(buttons).size).toBe(4);
    }
    const compare = pricing.getByText('Compare plans', { exact: true });
    await compare.focus();
    await page.keyboard.press('Enter');
    const table = pricing.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(5);
    await expect(table).toContainText('€1,490 per year');
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(table).not.toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width < 700) {
      const nav = page.getByRole('button', { name: 'Toggle navigation menu' });
      await nav.click();
      await expect(nav).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('link', { name: 'Compliance check', exact: true }).last()).toBeVisible();
      await nav.click();
      await expect(nav).toHaveAttribute('aria-expanded', 'false');
    }
  });
}
