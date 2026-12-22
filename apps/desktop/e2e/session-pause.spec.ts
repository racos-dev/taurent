import { makeEvent } from '@taurent/bridge/testing/fixtures/torrent';
import type { AutomationControl } from '@taurent/bridge/testing/mockBridgeContract';
import { expect, test, type Page } from '@playwright/test';
import { gotoDesktop, failNextMutation, readRecordedCalls } from './helpers/desktop';

const open = (page: Page, query = '') =>
  gotoDesktop(page, { path: `/${query}`, appScenario: 'connected', scenario: 'empty' });

const emit = (page: Page, event: ReturnType<typeof makeEvent>) =>
  page.evaluate((update) => {
    (window.__TAURENT_AUTOMATION__ as AutomationControl).emitMaindataSyncChanged(update);
  }, event);

const sessionCalls = async (page: Page) =>
  (await readRecordedCalls(page)).filter((call) => /setSessionPaused|torrents\.(pause|resume|start|stop)/.test(call.name));

test.describe('desktop session pause', () => {
  test('pauses and resumes, following only the live state', async ({ page }) => {
    await open(page);
    const pause = page.getByRole('button', { name: 'Pause session' });
    const resume = page.getByRole('button', { name: 'Resume session' });

    await pause.click();
    // No optimistic update: the control changes when sync reports it.
    await expect.poll(() => sessionCalls(page)).toEqual([{ name: 'transfer.setSessionPaused', args: [true] }]);
    await expect(pause).toBeEnabled();
    await emit(page, makeEvent(2, { session_state: true }));
    await resume.click();
    await expect.poll(() => sessionCalls(page)).toEqual([
      { name: 'transfer.setSessionPaused', args: [true] },
      { name: 'transfer.setSessionPaused', args: [false] },
    ]);

    // Changed by another client.
    await emit(page, makeEvent(3, { session_state: false }));
    await expect(pause).toBeVisible();
    await expect(resume).toHaveCount(0);
  });

  test('reports a failure once and keeps the state', async ({ page }) => {
    await open(page);
    const pause = page.getByRole('button', { name: 'Pause session' });
    await expect(pause).toBeVisible();
    await failNextMutation(page, 'transfer.setSessionPaused', 'HTTP 500');

    await pause.click();

    await expect(page.getByText('Could not pause the session')).toBeVisible();
    await expect(pause).toBeEnabled();
    expect(await sessionCalls(page)).toHaveLength(1);
  });

  for (const query of ['?mockLegacySessionPause=1', '?mockUnknownSessionState=1']) {
    test(`hides the control with ${query}`, async ({ page }) => {
      await open(page, query);
      await expect(page.getByRole('button', { name: /Alternative speed limits/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /(Pause|Resume) session/ })).toHaveCount(0);
    });
  }
});
