import { makeEvent } from '@taurent/bridge/testing/fixtures/torrent';
import type { AutomationControl } from '@taurent/bridge/testing/mockBridgeContract';
import { expect, test } from '@playwright/test';
import {
  failNextMutation,
  gotoDesktop,
  readEmittedTauriEvents,
  readLatestRecordedCall,
  readPendingMutationFailure,
  readMockWindowVisibility,
  readRecordedCalls,
  readMockWindowTitle,
  readSyncCallCount,
  requestMockWindowClose,
  waitForMockWebview,
} from './helpers/desktop';

const UPNP_LABEL = 'Use UPnP / NAT-PMP port forwarding from my router';

async function gotoSettingsServers(
  page: import('@playwright/test').Page,
  appScenario:
    | 'connected'
    | 'no-saved-servers'
    | 'no-saved-servers-failure'
    | 'saved-server-disconnected'
    | 'saved-server-unavailable'
    | 'saved-server-credential-missing'
    | 'saved-server-credential-unavailable' = 'connected',
) {
  await gotoDesktop(page, {
    path: '/settings-window?section=desktop-servers',
    appScenario,
    scenario: 'empty',
  });

  await expect(page.getByRole('heading', { name: 'Servers', exact: true }).first()).toBeVisible();
  await expect(page.getByText('Saved Server List')).toBeVisible();
}

function serverCard(page: import('@playwright/test').Page, name: string) {
  const nameText = page.getByText(name, { exact: true });
  return nameText.locator('xpath=ancestor::div[contains(@class,"group")][1]');
}

async function openAddServerForm(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Add New Server' }).click();
  await expect(page.getByRole('heading', { name: 'Add New Server' })).toBeVisible();
}

function addServerForm(page: import('@playwright/test').Page) {
  return page
    .getByRole('heading', { name: 'Add New Server' })
    .locator('xpath=ancestor::div[.//input[@placeholder="My Home Server"]][1]');
}

async function fillAddServerForm(
  page: import('@playwright/test').Page,
  values: { name: string; url: string; username: string; password: string },
) {
  const form = addServerForm(page);
  const inputs = form.locator('input');
  await inputs.nth(0).fill(values.name);
  await inputs.nth(1).fill(values.url);
  await inputs.nth(2).fill(values.username);
  await form.locator('input[type="password"]').fill(values.password);
}

async function toggleRemoteCheckbox(page: import('@playwright/test').Page, label: string) {
  const labelText = page.getByText(label, { exact: true });
  const row = labelText.locator(
    'xpath=ancestor::div[contains(@class,"flex") and contains(@class,"gap-3")][1]',
  );

  await expect(row).toBeVisible();

  const toggleButton = row.locator('xpath=./div[1]//button[1]');
  await expect(toggleButton).toBeVisible();
  await expect(toggleButton).toBeEnabled();
  await toggleButton.click();
}

test.describe('desktop utility windows', () => {
  test('switches the settings window to Romanian at runtime', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/settings-window',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await page.getByRole('button', { name: 'Language', exact: true }).click();
    await page.getByTestId('language-selector').click();
    await page.getByRole('option', { name: 'Română', exact: true }).click();

    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { name: 'Setări', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Limbă', exact: true })).toBeVisible();
    await expect.poll(() => readMockWindowTitle(page)).toBe('Setări');
    await expect.poll(async () => {
      const calls = await readRecordedCalls(page);
      return calls.some((call) => call.name === 'syncNativeUiLabels');
    }).toBe(true);
  });

  test('renders settings for a connected session', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/settings-window',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await expect(page.getByRole('heading', { name: 'App Behavior' })).toBeVisible();

    await expect.poll(async () => {
      const calls = await readRecordedCalls(page);
      return calls.some((call) => call.name === 'application.getPreferences');
    }).toBe(true);
  });

  test('updates tracker announces and request latency from live statistics', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 520 });
    await gotoDesktop(page, { path: '/statistics-window' });
    const queued = page.getByText('Queued tracker announces').locator('..').locator('span').last();
    const latency = page.getByText('Request latency').locator('..').locator('span').last();
    const emit = (event: ReturnType<typeof makeEvent>) => page.evaluate((update) => {
      (window.__TAURENT_AUTOMATION__ as AutomationControl).emitMaindataSyncChanged(update);
    }, event);

    await expect(queued).toHaveText('N/A');
    await expect(latency).toHaveText('N/A');
    await expect(latency).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.__TAURENT_AUTOMATION__!.clearRecordedCalls());
    await emit(makeEvent(2, { queued_tracker_announces: 4, request_latency: 315 }));
    await expect(queued).toHaveText('4');
    await expect(latency).toHaveText('315 µs');
    await emit({ ...makeEvent(3, { queued_tracker_announces: 8 }), session_generation: 0 });
    await emit(makeEvent(3, { request_latency: 0 }));
    await expect(latency).toHaveText('0 µs');
    await expect(queued).toHaveText('4');
    await emit(makeEvent(4, { queued_tracker_announces: 0 }));
    await expect(queued).toHaveText('0');
    const calls = await readRecordedCalls(page);
    expect(calls.filter(call => /syncMaindata|getMaindataSnapshot/.test(call.name))).toEqual([]);
  });

  test('hides new statistics on older servers', async ({ page }) => {
    await gotoDesktop(page, { path: '/statistics-window?mockLegacyStatistics=1' });
    await expect(page.getByText('Average time in queue')).toBeVisible();
    await expect(page.getByText('Queued tracker announces')).toHaveCount(0);
    await expect(page.getByText('Request latency')).toHaveCount(0);
  });

  test('shows a graceful disconnected fallback in statistics window', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/statistics-window',
      appScenario: 'saved-server-disconnected',
      scenario: 'empty',
    });

    await expect(page.getByText('Not connected')).toBeVisible();
    await expect(page.getByText('Connect to a qBittorrent server to view statistics.')).toBeVisible();

    const syncCalls = await readSyncCallCount(page);
    expect(syncCalls).toBe(0);
  });

  test('keeps dirty settings open when close confirm returns stay', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/settings-window?section=remote-connection',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await toggleRemoteCheckbox(page, UPNP_LABEL);
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    await expect.poll(() => requestMockWindowClose(page)).toBe(false);
    await expect(page.getByText('Unsaved Changes', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stay', exact: true }).click();

    await expect.poll(() => readMockWindowVisibility(page)).toBe(true);
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    const calls = await readRecordedCalls(page);
    expect(calls.some((call) => call.name === 'application.setPreferences')).toBe(false);
  });

  test('discards dirty settings and closes when close confirm returns discard', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/settings-window?section=remote-connection',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await toggleRemoteCheckbox(page, UPNP_LABEL);
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    await expect.poll(() => requestMockWindowClose(page)).toBe(false);
    await expect(page.getByText('Unsaved Changes', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Discard & Close', exact: true }).click();

    await expect.poll(() => readMockWindowVisibility(page)).toBe(false);

    const calls = await readRecordedCalls(page);
    expect(calls.some((call) => call.name === 'application.setPreferences')).toBe(false);
  });

  test('keeps dirty settings open after a failed save and closes on retry', async ({ page }) => {
    await gotoDesktop(page, {
      path: '/settings-window?section=remote-connection',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await toggleRemoteCheckbox(page, UPNP_LABEL);
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    await expect.poll(() => requestMockWindowClose(page)).toBe(false);
    await expect(page.getByText('Unsaved Changes', { exact: true })).toBeVisible();
    await failNextMutation(page, 'application.setPreferences', 'Save failed');
    await page.getByRole('button', { name: 'Save & Close', exact: true }).click();
    // Fail the automatic retry too.
    await expect.poll(() => readPendingMutationFailure(page)).toBeNull();
    await failNextMutation(page, 'application.setPreferences', 'Save failed');
    await expect(page.getByText('Could not save settings. Try again.')).toBeVisible();
    expect(await readMockWindowVisibility(page)).toBe(true);

    await expect.poll(() => requestMockWindowClose(page)).toBe(false);
    await page.getByRole('button', { name: 'Save & Close', exact: true }).click();

    await expect.poll(() => readMockWindowVisibility(page)).toBe(false);

    const calls = await readRecordedCalls(page);
    expect(calls.filter((call) => call.name === 'application.setPreferences').map((call) => call.args))
      .toEqual([[{ upnp: true }], [{ upnp: true }], [{ upnp: true }]]);
    await expect.poll(async () => (await readEmittedTauriEvents(page))
      .filter((event) => event.event === 'resource-invalidated')
      .map((event) => event.payload))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ resource: 'preferences' }),
        expect.objectContaining({ resource: 'torrents' }),
      ]));
  });

  test('renders the saved servers section for a connected session', async ({ page }) => {
    await gotoSettingsServers(page, 'connected');

    await expect(page.getByText('Mock Server', { exact: true })).toBeVisible();
    await expect(page.getByText('http://localhost:8080', { exact: true })).toBeVisible();
    await expect(page.getByText('Active', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add New Server' })).toBeVisible();

    await expect.poll(async () => {
      const calls = await readRecordedCalls(page);
      return {
        listed: calls.some((call) => call.name === 'servers.listServers'),
        active: calls.some((call) => call.name === 'servers.getActiveServer'),
      };
    }).toEqual({ listed: true, active: true });
  });

  test('adds a saved server by filling the form and submitting directly', async ({ page }) => {
    await gotoSettingsServers(page, 'connected');
    await openAddServerForm(page);

    await fillAddServerForm(page, {
      name: 'Office Server',
      url: 'http://office.example:8080',
      username: 'operator',
      password: 'secret',
    });

    // No test-connection step — submit directly
    await addServerForm(page).getByRole('button', { name: 'Add Server', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Add New Server' })).toHaveCount(0);
    await expect(page.getByText('Office Server', { exact: true })).toBeVisible();

    const call = await readLatestRecordedCall(page, 'servers.addServer');
    expect(call?.args[0]).toEqual(expect.objectContaining({
      name: 'Office Server',
      url: 'http://office.example:8080',
      username: 'operator',
      password: 'secret',
    }));
  });

  test('shows inline credential health for saved servers with unavailable credentials', async ({ page }) => {
    await gotoSettingsServers(page, 'saved-server-credential-unavailable');

    const card = serverCard(page, 'Credential Unavailable Server');
    await expect(card.getByText('http://localhost:8080', { exact: true })).toBeVisible();
    await expect(card.getByText('Unavailable', { exact: true })).toBeVisible();

    await expect.poll(async () => {
      const calls = await readRecordedCalls(page);
      return {
        listed: calls.some((call) => call.name === 'servers.listServers'),
        active: calls.some((call) => call.name === 'servers.getActiveServer'),
      };
    }).toEqual({ listed: true, active: true });
  });

  test('retries a failed edit and reconnects the active server after saving', async ({ page }) => {
    await gotoSettingsServers(page, 'connected');

    const card = serverCard(page, 'Mock Server');
    await card.getByTitle('Edit server').click();
    const editForm = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Edit Server' }) });
    await expect(editForm.getByRole('heading', { name: 'Edit Server' })).toBeVisible();

    await editForm.locator('input').nth(0).fill('Mock Server Updated');
    await editForm.locator('input').nth(1).fill('http://updated.example:9090/api/v2/');
    await editForm.locator('input').nth(2).fill('updated-user');
    const save = editForm.getByRole('button', { name: 'Save Changes' });
    await failNextMutation(page, 'servers.updateServer', 'Update rejected');
    await save.click();
    await expect(editForm.getByText('Could not save settings. Try again.')).toBeVisible();
    await expect(editForm.locator('input').first()).toHaveValue('Mock Server Updated');
    expect(await readLatestRecordedCall(page, 'sessionConnectById')).toBeNull();

    await save.click();
    await expect(page.getByText('Mock Server Updated', { exact: true })).toBeVisible();
    await expect(page.getByText('http://updated.example:9090', { exact: true })).toBeVisible();

    expect((await readLatestRecordedCall(page, 'sessionConnectById'))?.args).toEqual(['mock-server-id']);
    const call = await readLatestRecordedCall(page, 'servers.updateServer');
    expect(call?.args[0]).toEqual({
      id: 'mock-server-id',
      name: 'Mock Server Updated',
      url: 'http://updated.example:9090',
      username: 'updated-user',
      allow_invalid_certs: false,
    });
  });

  test('can allow an untrusted certificate while disconnected', async ({ page }) => {
    await gotoSettingsServers(page, 'saved-server-unavailable');

    await serverCard(page, 'Mock Server').getByTitle('Edit server').click();
    const editForm = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Edit Server' }) });
    const certificate = editForm.getByRole('button', { name: /Allow untrusted certificate/ });
    await expect(certificate).toHaveAttribute('aria-pressed', 'false');
    await certificate.click();
    await editForm.getByRole('button', { name: 'Save Changes' }).click();

    await expect.poll(async () => (await readLatestRecordedCall(page, 'servers.updateServer'))?.args[0])
      .toMatchObject({ id: 'mock-server-id', allow_invalid_certs: true });
    // The reconnect fails in this scenario, so the form stays open; reopen it to read the saved value.
    await editForm.getByRole('button', { name: 'Cancel' }).click();
    await serverCard(page, 'Mock Server').getByTitle('Edit server').click();
    await expect(certificate).toHaveAttribute('aria-pressed', 'true');
  });

  test('shows visible feedback and preserves active server on failed atomic switch', async ({ page }) => {
    // Navigate first so window.__TAURENT_AUTOMATION__ is installed, then inject failure
    await gotoSettingsServers(page, 'connected');

    // Inject a mutation failure so the atomic switch rejects with a clear error
    await failNextMutation(page, 'sessionSwitchServerById', 'Server connection failed');

    // Add a second server to switch to
    await openAddServerForm(page);
    await fillAddServerForm(page, {
      name: 'Backup Server',
      url: 'http://backup.example:8080',
      username: 'backup-user',
      password: 'backup-secret',
    });
    // No test-connection step — submit directly
    await addServerForm(page).getByRole('button', { name: 'Add Server', exact: true }).click();

    // Attempt to switch to Backup Server — the atomic switch should fail visibly
    const backupCard = serverCard(page, 'Backup Server');
    await backupCard.getByRole('button', { name: 'Connect', exact: true }).click();

    // Inline switch error should appear in the panel (switchError state).
    // The injected error contains "connection", which is classified as a network
    // error and rendered with the network message rather than the generic
    // server-switch fallback.
    await expect(page.getByText('Cannot reach the server. Check the address and your network connection.')).toBeVisible({ timeout: 5000 });

    // Verify sessionSwitchServerById was called (atomic path), not selectServer + sessionConnectById
    const call = await readLatestRecordedCall(page, 'servers.sessionSwitchServerById');
    expect(call?.args).toEqual(['mock-server-2']);

    // Neither selectServer nor sessionConnectById should have been called — this proves
    // the previous session was preserved without calling the legacy non-atomic path.
    // The UI's activeServerIdOverride is driven by session events, which mocks do not
    // emit on failure, so we cannot use the Active badge for this assertion.
    const selectServerCalls = (await readRecordedCalls(page)).filter((c) => c.name === 'servers.selectServer');
    const connectCalls = (await readRecordedCalls(page)).filter((c) => c.name === 'sessionConnectById');
    expect(selectServerCalls.length).toBe(0);
    expect(connectCalls.length).toBe(0);
  });

  test('switches the active server from settings', async ({ page }) => {
    await gotoSettingsServers(page, 'connected');
    await openAddServerForm(page);

    await fillAddServerForm(page, {
      name: 'Backup Server',
      url: 'http://backup.example:8080',
      username: 'backup-user',
      password: 'backup-secret',
    });

    // No test-connection step — submit directly
    await addServerForm(page).getByRole('button', { name: 'Add Server', exact: true }).click();

    const backupCard = serverCard(page, 'Backup Server');
    await backupCard.getByRole('button', { name: 'Connect', exact: true }).click();

    await expect(backupCard.getByText('Active', { exact: true })).toBeVisible();
    await expect(serverCard(page, 'Mock Server').getByText('Active', { exact: true })).toHaveCount(0);

    // Atomic switch path: servers.sessionSwitchServerById should be called, not selectServer + sessionConnectById
    const call = await readLatestRecordedCall(page, 'servers.sessionSwitchServerById');
    expect(call?.args).toEqual(['mock-server-2']);
  });

  test('removes a saved server from settings', async ({ page }) => {
    await gotoSettingsServers(page, 'connected');
    await openAddServerForm(page);

    await fillAddServerForm(page, {
      name: 'Temporary Server',
      url: 'http://temp.example:8080',
      username: 'temp-user',
      password: 'temp-secret',
    });

    // No test-connection step — submit directly
    await addServerForm(page).getByRole('button', { name: 'Add Server', exact: true }).click();

    const tempCard = serverCard(page, 'Temporary Server');
    await tempCard.getByTitle('Delete server').click();

    // The delete flow opens a dialog-host window; navigate to it to interact.
    await waitForMockWebview(page, { dialog: 'server-delete' });
    await gotoDesktop(page, {
      path: '/dialog-host-window',
      appScenario: 'connected',
      scenario: 'empty',
      searchParams: {
        dialog: 'server-delete',
        serverId: 'mock-server-2',
        serverName: 'Temporary Server',
      },
    });

    await expect(page.getByText('Delete "Temporary Server"?')).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    const call = await readLatestRecordedCall(page, 'servers.removeServer');
    expect(call?.args).toEqual(['mock-server-2']);
  });
});
