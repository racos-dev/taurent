import { expect, test } from '@playwright/test';
import { gotoDesktop } from './helpers/desktop';

test('shows the refetched plugin version after updating search plugins', async ({ page }) => {
  await gotoDesktop(page, { path: '/search' });
  await page.getByRole('button', { name: 'Manage plugins' }).click();
  await expect(page.getByText('v1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Update All' }).click();
  await expect(page.getByText('v2', { exact: true })).toBeVisible();
});
