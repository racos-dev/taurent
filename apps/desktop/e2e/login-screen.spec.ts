import { expect, test } from '@playwright/test';
import { gotoDesktop, readRecordedCalls, waitForMockWebview } from './helpers/desktop';

test.describe('login screen with a server that cannot connect', () => {
  test('opens server settings from the card', async ({ page }) => {
    await gotoDesktop(page, { path: '/login', appScenario: 'saved-server-unavailable' });

    const edit = page.getByRole('button', { name: 'Edit Server' });
    await edit.focus();
    await expect(edit).toHaveCSS('opacity', '1');
    await edit.press('Enter');

    await waitForMockWebview(page, { label: 'settings', url: 'section=desktop-servers' });
    const calls = await readRecordedCalls(page);
    expect(calls.some((call) => call.name === 'sessionConnectById')).toBe(false);
  });

  test('retries from the card after the startup auto-connect failed', async ({ page }) => {
    await gotoDesktop(page, { appScenario: 'saved-server-unavailable' });
    await expect(page).toHaveURL(/\/login/);
    const connects = async () =>
      (await readRecordedCalls(page)).filter((call) => call.name === 'sessionConnectById').length;
    expect(await connects()).toBe(1);

    // Rust reports a failed connect with the server id still attached; the mock's
    // sessionConnectById does not emit that event, so do it here.
    await page.evaluate(() => {
      const automation = window.__TAURENT_AUTOMATION__ as unknown as {
        emitSessionChanged(event: Record<string, unknown>): void;
      };
      automation.emitSessionChanged({
        session_generation: 1,
        server_id: 'mock-server-id',
        status: 'error',
        last_error: 'network error: connection failed: invalid peer certificate: UnknownIssuer',
      });
    });

    await page.getByTestId('login-server-card').click();

    await expect.poll(connects).toBe(2);
  });
});
