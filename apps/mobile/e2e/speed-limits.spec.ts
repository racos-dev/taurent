import { expect, test, type Page } from '@playwright/test';
import { failNextMutation, gotoMobile, readPendingMutationFailure, readRecordedCalls, waitForHomeReady } from './helpers/mobile';

async function openModal(page: Page, searchParams: Record<string, string> = {}) {
  await gotoMobile(page, { path: '/', appScenario: 'connected', scenario: 'empty', searchParams });
  await waitForHomeReady(page);
  // Long press and context menu open the same modal.
  await page.locator('button[title^="Alternative speed limits"]').click({ button: 'right' });
  return page.getByRole('dialog');
}

/** Older servers keep the two-field modal for the active mode. */
async function openSpeedLimits(page: Page) {
  const dialog = await openModal(page, { mockLegacySpeedLimits: '1' });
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

  test('edits normal and alternative limits together and keeps edits on failure', async ({ page }) => {
    const dialog = await openModal(page);
    const alternativeUpload = dialog.getByRole('group', { name: 'Alternative limits' }).getByLabel('Upload', { exact: true });
    await alternativeUpload.fill('128');

    await failNextMutation(page, 'transfer.setSpeedLimits', 'Rate limit cannot be set');
    await dialog.getByRole('button', { name: 'Set' }).click();
    await expect(page.getByText('Could not update speed limits. Try again.')).toBeVisible();
    await expect(alternativeUpload).toHaveValue('128');

    await dialog.getByRole('button', { name: 'Set' }).click();
    await expect(dialog).toBeHidden();
    const limits = { dl_limit: 50 * 1024, up_limit: 1500, alt_dl_limit: 10 * 1024, alt_up_limit: 128 * 1024 };
    const calls = await readRecordedCalls(page);
    expect(calls).toEqual(expect.arrayContaining([{ name: 'transfer.setSpeedLimits', args: [limits, 1] }]));
    expect(calls.some(({ name }) => name === 'application.setPreferences')).toBe(false);
  });
});
