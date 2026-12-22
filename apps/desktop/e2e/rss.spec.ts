import { expect, test } from '@playwright/test';
import { gotoDesktop } from './helpers/desktop';

test('creates, edits, renames and clones an RSS rule, keeping the editor open on failure', async ({ page }) => {
  await gotoDesktop(page, { path: '/rss', appScenario: 'connected', scenario: 'empty' });
  const dialog = page.getByRole('dialog');
  // Create and rename retry once, so both attempts have to be rejected.
  const rejectTwice = async (operation: string, submit: () => Promise<void>) => {
    const failNext = () =>
      page.evaluate((op) => window.__TAURENT_AUTOMATION__?.setNextMutationFailure(op, 'rejected'), operation);
    await failNext();
    await submit();
    await page.waitForFunction(() => window.__TAURENT_AUTOMATION__?.getPendingMutationFailure() === null);
    await failNext();
    await expect(page.getByText('RSS feeds and rules could not be loaded.')).toBeVisible();
  };

  await page.getByRole('tab', { name: 'Rules (0)' }).click();
  await page.getByRole('button', { name: 'Create RSS Rule' }).click();
  await dialog.getByPlaceholder('e.g. MyAnimeRule').fill('Shows');
  await dialog.getByPlaceholder('e.g. 720p or S01').fill('720p');
  await rejectTwice('qBClient.setRssRule', () => dialog.getByRole('button', { name: 'Create RSS Rule' }).click());
  await expect(dialog.getByPlaceholder('e.g. 720p or S01')).toHaveValue('720p');
  await dialog.getByRole('button', { name: 'Create RSS Rule' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Shows', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Edit rule' }).click();
  await dialog.getByPlaceholder('e.g. 720p or S01').fill('1080p');
  await dialog.getByRole('button', { name: 'Save Rule' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('1080p', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Edit rule' }).click();
  await dialog.getByPlaceholder('Leave empty to keep current name').fill('Series');
  await rejectTwice('qBClient.renameRssRule', () => dialog.getByRole('button', { name: 'Rename' }).click());
  await expect(dialog.getByRole('button', { name: 'Rename' })).toBeEnabled();
  await expect(dialog.getByPlaceholder('Leave empty to keep current name')).toHaveValue('Series');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Series', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Edit rule' }).click();
  const name = dialog.getByPlaceholder('Leave empty to keep current name');
  const clone = dialog.getByRole('button', { name: 'Clone' });
  await expect(clone).toBeDisabled();
  await name.fill('   ');
  await expect(clone).toBeDisabled();
  await name.fill(' Series copy ');
  await page.evaluate(() => window.__TAURENT_AUTOMATION__?.setNextMutationFailure('qBClient.cloneRssRule', 'rejected'));
  await clone.click();
  await expect(dialog.getByRole('alert')).toContainText('Could not confirm the clone');
  await expect(name).toHaveValue(' Series copy ');
  await clone.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Series', { exact: true })).toBeVisible();
  await expect(page.getByText('Series copy', { exact: true })).toBeVisible();
  await expect(page.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(page.getByText('1080p', { exact: true })).toHaveCount(2);

  await page.getByRole('button', { name: 'Edit rule' }).first().click();
  await name.fill(' Series copy ');
  await expect(clone).toBeDisabled();
});
