import { expect, test } from '@playwright/test';
import { failNextMutation, gotoMobile, readRecordedCalls } from './helpers/mobile';

test.describe('first-run add-server flow', () => {
  test('explains an untrusted certificate, keeps the form and can opt in', async ({ page }) => {
    await gotoMobile(page, { appScenario: 'no-saved-servers' });
    await expect(page).toHaveURL(/\/add-server$/);

    await page.getByPlaceholder('My Home Server').fill('Pi');
    await page.getByPlaceholder('https://server:8080').fill('https://pi.local:8080');
    await page.getByPlaceholder('admin').fill('admin');
    await page.locator('input[type="password"]').fill('secret');
    await failNextMutation(
      page,
      'sessionSwitchServerById',
      'network error: connection failed: error sending request for url (https://pi.local:8080/api/v2/auth/login): client error (Connect): invalid peer certificate: UnknownIssuer',
    );
    await page.getByRole('button', { name: 'Add Server' }).click();

    await expect(page.getByText(/HTTPS certificate isn't trusted/)).toBeVisible();
    await expect(page.getByPlaceholder('My Home Server')).toHaveValue('Pi');
    await expect(page.getByPlaceholder('https://server:8080')).toHaveValue('https://pi.local:8080');
    await expect(page.locator('input[type="password"]')).toHaveValue('secret');

    await page.getByRole('button', { name: /Allow untrusted certificate/ }).click();
    await page.getByRole('button', { name: 'Add Server' }).click();

    await expect(page).toHaveURL(/\/$/);
    const calls = await readRecordedCalls(page);
    expect(calls.filter((call) => call.name === 'servers.removeServer')).toHaveLength(1);
    expect(calls.filter((call) => call.name === 'servers.addServer').at(-1)?.args[0]).toMatchObject({
      allow_invalid_certs: true,
    });
  });
});
