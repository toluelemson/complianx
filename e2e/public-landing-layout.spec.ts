import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

for (const width of [1440, 390, 320]) {
  test(`original public design and FAQ are usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem('neuraldocx_trial_modal_dismissed_until', String(Date.now() + 60_000));
    });
    await page.goto('/');
    const hero = page.locator('#product');
    await expect(hero.getByRole('heading', { name: 'EU AI Act documentation, ready for review.' })).toBeVisible();
    await expect(hero.getByRole('link', { name: 'Start the classification questionnaire' })).toHaveAttribute('href', '/eu-ai-act-checker?source=hero');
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
    await pricing.getByRole('button', { name: 'View features' }).first().click();
    const features = page.getByRole('dialog', { name: 'Trial features' });
    await expect(features).toBeVisible();
    await features.getByRole('button', { name: 'Close' }).click();
    await expect(features).not.toBeVisible();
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
