import { expect, test, type Page } from '@playwright/test';
import { failNextMutation, gotoDesktop, readMockWindowVisibility, readRecordedCalls } from './helpers/desktop';

async function openGlobalLimits(page: Page, searchParams: Record<string, string> = {}) {
  await gotoDesktop(page, {
    path: '/dialog-host-window?dialog=transfer-limit&openId=1',
    appScenario: 'connected',
    scenario: 'empty',
    searchParams: { mode: 'combined', ...searchParams },
  });
}

test.describe('desktop global speed limits', () => {
  test('edits normal and alternative limits together and keeps edits on failure', async ({ page }) => {
    await openGlobalLimits(page);
    const normal = page.getByRole('group', { name: 'Normal limits' });
    const alternative = page.getByRole('group', { name: 'Alternative limits' });
    await expect(normal.getByLabel('Download', { exact: true })).toHaveValue('50');
    await expect(normal.getByLabel('Download', { exact: true })).toBeFocused();
    await alternative.getByLabel('Upload', { exact: true }).fill('128');

    await failNextMutation(page, 'transfer.setSpeedLimits', 'Rate limit cannot be set');
    await page.getByRole('button', { name: 'Set', exact: true }).click();
    await expect(page.getByText('Could not update speed limits. Try again.')).toBeVisible();
    await expect(alternative.getByLabel('Upload', { exact: true })).toHaveValue('128');

    await page.getByRole('button', { name: 'Set', exact: true }).click();
    await expect.poll(() => readMockWindowVisibility(page)).toBe(false);
    const limits = { dl_limit: 50 * 1024, up_limit: 1500, alt_dl_limit: 10 * 1024, alt_up_limit: 128 * 1024 };
    const writes = (await readRecordedCalls(page)).filter(({ name }) => name === 'transfer.setSpeedLimits');
    expect(writes).toEqual([
      { name: 'transfer.setSpeedLimits', args: [limits, 1] },
      { name: 'transfer.setSpeedLimits', args: [limits, 1] },
    ]);
  });

  test('older servers keep the two normal limits', async ({ page }) => {
    await openGlobalLimits(page, { mockLegacySpeedLimits: '1' });
    await expect(page.locator('input[type="number"]')).toHaveCount(2);
    await page.locator('input[type="number"]').first().fill('1024');
    await page.getByRole('button', { name: 'Set', exact: true }).click();

    await expect.poll(() => readMockWindowVisibility(page)).toBe(false);
    const calls = await readRecordedCalls(page);
    expect(calls).toEqual(expect.arrayContaining([{ name: 'transfer.setDownloadLimit', args: [1024 * 1024] }]));
    expect(calls.some(({ name }) => name.endsWith('SpeedLimits'))).toBe(false);
  });
});
