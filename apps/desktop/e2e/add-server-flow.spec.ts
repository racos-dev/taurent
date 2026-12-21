import { expect, test } from '@playwright/test';
import { failNextMutation, gotoDesktop, readRecordedCalls } from './helpers/desktop';

test.describe('first-run add-server flow', () => {
  test('completes the full add-server flow: fill → normalize → add → redirect', async ({ page }) => {
    await gotoDesktop(page, { appScenario: 'no-saved-servers' });

    // Verify we're on the add-server screen
    await expect(page).toHaveURL(/\/add-server$/);
    await expect(page.getByTestId('add-server-screen')).toBeVisible();

    // Fill in the form
    await page.getByPlaceholder('My Home Server').fill('Test Server');
    await page.getByPlaceholder('https://server:8080').fill('http://test.example:8080');
    await page.locator('input').nth(2).fill('admin');
    await page.locator('input[type="password"]').fill('secret');

    // Click "Add Server"
    await page.getByRole('button', { name: 'Add Server' }).click();

    // Verify navigation to home
    await expect(page).toHaveURL(/\/$/);

    // Verify bridge calls
    const calls = await readRecordedCalls(page);
    expect(calls.some((call) => call.name === 'servers.addServer')).toBe(true);
    expect(calls.some((call) => call.name === 'servers.normalizeServerUrl')).toBe(true);
  });

  test('explains an untrusted certificate, keeps the form and can opt in', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await gotoDesktop(page, { appScenario: 'no-saved-servers' });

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
    // Both ends of the now taller form stay reachable. Scroll with scrollIntoView and
    // measure, because Playwright's click would also scroll an overflow-hidden box.
    for (const target of [
      page.getByRole('heading', { name: 'Add New Server' }),
      page.getByRole('button', { name: 'Add Server' }),
    ]) {
      await target.evaluate((element) => element.scrollIntoView({ block: 'nearest' }));
      await expect(target).toBeInViewport({ ratio: 1 });
    }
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

  test('shows URL validation error for invalid URL', async ({ page }) => {
    await gotoDesktop(page, { appScenario: 'no-saved-servers' });

    // Enter a URL with a scheme but missing hostname
    await page.getByPlaceholder('https://server:8080').fill('http://');
    // Trigger blur to ensure validation runs
    await page.getByPlaceholder('admin').click();

    // Verify validation error appears on the URL field
    // new URL('http://') throws, so we get "Invalid URL format"
    await expect(page.getByText(/invalid url format/i)).toBeVisible({ timeout: 10000 });
  });
});
