import { expect, test, type Page } from '@playwright/test';
import { failNextMutation, gotoMobile, readPendingMutationFailure, readRecordedCalls, waitForHomeReady } from './helpers/mobile';

async function openSpeedLimits(page: Page) {
  await gotoMobile(page, { path: '/', appScenario: 'connected', scenario: 'empty' });
  await waitForHomeReady(page);
  // Long press and context menu open the same modal.
  await page.locator('button[title^="Alternative speed limits"]').click({ button: 'right' });
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="number"]').first().fill('128');
  return dialog;
}

const PAIRED_WRITE = { name: 'application.setPreferences', args: [{ dl_limit: 128 * 1024, up_limit: 0 }] };

test.describe('mobile global speed limits', () => {
  test('writes both limits in one preferences call and closes', async ({ page }) => {
    const dialog = await openSpeedLimits(page);
    await dialog.getByRole('button', { name: 'Set' }).click();

    await expect(dialog).toBeHidden();
    expect(await readRecordedCalls(page)).toEqual(expect.arrayContaining([PAIRED_WRITE]));
  });

  test('keeps the modal open and reports a failed write', async ({ page }) => {
    const dialog = await openSpeedLimits(page);
    await failNextMutation(page, 'application.setPreferences', 'Rate limit cannot be set');
    await dialog.getByRole('button', { name: 'Set' }).click();
    // Mutations retry once, so fail the retry too.
    await expect.poll(() => readPendingMutationFailure(page)).toBeNull();
    await failNextMutation(page, 'application.setPreferences', 'Rate limit cannot be set');

    await expect(page.getByText('Could not update speed limits. Try again.')).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(await readRecordedCalls(page)).toEqual(expect.arrayContaining([PAIRED_WRITE]));
  });
});
