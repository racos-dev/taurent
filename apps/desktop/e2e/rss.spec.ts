import { expect, test } from '@playwright/test';
import { failNextMutation, gotoDesktop, readMockWindowVisibility, readRecordedCalls, waitForMockWebview } from './helpers/desktop';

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

const transfer = 'qBClient.transferRssRules';

test('exports rules for the displayed session and handles file errors and cancellation', async ({ page }) => {
  await gotoDesktop(page, { path: '/rss' });
  await page.getByRole('tab', { name: 'Rules (0)' }).click();
  const save = page.getByRole('button', { name: 'Export rules' });
  await failNextMutation(page, transfer, 'rss_file_write');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Cannot save the file');
  await save.click();
  await expect(page.getByText('RSS rules saved.')).toBeVisible();
  expect((await readRecordedCalls(page)).filter(call => call.name === transfer).map(call => call.args))
    .toEqual([['export', 'mock-server-id', 1], ['export', 'mock-server-id', 1]]);

  await gotoDesktop(page, { path: '/rss?mockCancelRssFile=1' });
  await page.getByRole('tab', { name: 'Rules (0)' }).click();
  await save.click();
  await expect(save).toBeEnabled();
  await expect(page.getByText('RSS rules saved.')).toBeHidden();
  await expect(page.getByRole('alert')).toBeHidden();
});

test('confirms the import destination and merge, then handles rejection without exposing details', async ({ page }) => {
  await gotoDesktop(page, { path: '/rss' });
  await page.getByRole('tab', { name: 'Rules (0)' }).click();
  await page.getByRole('button', { name: 'Import rules' }).click();
  const dialog = await waitForMockWebview(page, { dialog: 'confirm', type: 'rss-import' });
  expect((await readRecordedCalls(page)).some(call => call.name === transfer)).toBe(false);

  const popup = await page.context().newPage();
  await gotoDesktop(popup, { path: dialog.url });
  await expect(popup.getByText('Import RSS rules into “Mock Server”?')).toBeVisible();
  await expect(popup.getByText(/adds new rules and overwrites rules with the same name. Other rules stay unchanged/)).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => readMockWindowVisibility(popup)).toBe(false);
  expect((await readRecordedCalls(popup)).some(call => call.name === transfer)).toBe(false);

  await gotoDesktop(popup, { path: dialog.url });
  const submit = popup.getByRole('button', { name: 'Choose file and import' });
  for (const [failure, message] of [
    ['invalid_rss_json', 'Invalid RSS rules JSON'],
    ['rss_file_read', 'Cannot read the file'],
    ['HTTP error 400 private data', 'The server rejected the import'],
    ['stale_session_generation', 'The server session changed'],
  ]) {
    await failNextMutation(popup, transfer, failure);
    await submit.click();
    await expect(popup.getByRole('alert')).toContainText(message);
    await expect(popup.getByText(/private data/)).toBeHidden();
  }
  await submit.click();
  await expect.poll(() => readMockWindowVisibility(popup)).toBe(false);
  const imports = (await readRecordedCalls(popup)).filter(call => call.name === transfer);
  expect(imports).toHaveLength(5);
  expect(imports.at(-1)?.args).toEqual(['import', 'mock-server-id', 1]);

  // Mock webviews run in isolation. Deliver the native success event to the main window.
  await page.evaluate(() => {
    window.__TAURENT_AUTOMATION__?.clearRecordedCalls();
    window.__TAURENT_AUTOMATION__?.emitResourceInvalidated({
      server_id: 'mock-server-id', session_generation: 1, resource: 'rss',
    });
  });
  await expect.poll(async () => (await readRecordedCalls(page)).some(call => call.name === 'qBClient.getRssRules')).toBe(true);
});

test('keeps rule editing without file actions on older servers', async ({ page }) => {
  await gotoDesktop(page, { path: '/rss?mockLegacyRssRules=1' });
  await page.getByRole('tab', { name: 'Rules (0)' }).click();
  await expect(page.getByRole('button', { name: 'Create RSS Rule' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Import rules|Export rules/ })).toHaveCount(0);
});
