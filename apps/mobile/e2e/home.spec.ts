import { expect, test } from '@playwright/test';
import { createTorrent } from '@taurent/bridge/testing/fixtures/torrent';
import { failNextMutation, gotoMobile, readRecordedCalls, waitForHomeReady } from './helpers/mobile';

// Persistent shell tab labels — rendered by MobileShell's bottom tab bar
// and reused across every assertion to prove the tab bar survives shell
// layout changes and in-shell route navigation.
const TAB_LABELS = ['Torrents', 'Search', 'RSS', 'Settings'] as const;

// Minimum interactive hit area introduced by the T169 mobile control-density
// pass. The mobile density provider opts shared primitives into this target
// (via `min-h-11` / `h-11 w-11` helper classes), so regression coverage
// asserts the new baseline rather than the previous compact dimensions.
const MOBILE_MIN_TOUCH_TARGET_PX = 44;

async function expectMinTouchTarget(
  locator: import('@playwright/test').Locator,
  minSize: number = MOBILE_MIN_TOUCH_TARGET_PX,
) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  if (!box) {
    return;
  }
  expect(box.height).toBeGreaterThanOrEqual(minSize);
  expect(box.width).toBeGreaterThanOrEqual(minSize);
}

async function expectTabBarVisible(page: import('@playwright/test').Page) {
  const tabBar = page.getByRole('navigation');
  await expect(tabBar).toBeVisible();
  for (const label of TAB_LABELS) {
    const link = tabBar.getByRole('link', { name: label });
    await expect(link).toBeVisible();
    // Mobile tab items consume the shared `TAB_BAR_PILL_ITEM_CLASSES.mobile`
    // class which now enforces `min-h-11`; the regression coverage ensures
    // the larger touch target actually lands in the rendered tab items.
    await expectMinTouchTarget(link);
  }
}

async function expectFabAboveTabBar(page: import('@playwright/test').Page) {
  const tabBar = page.getByRole('navigation');
  const fab = page.locator('button[title="Add Torrent"]');
  await expect(fab).toBeVisible();
  // The FAB itself is a 48px (h-12 w-12) circle — comfortably above the
  // 44px touch-target baseline. Asserting both axes keeps regression
  // coverage honest if the FAB sizing is reduced in the future.
  await expectMinTouchTarget(fab);

  const [tabBarBox, fabBox] = await Promise.all([
    tabBar.boundingBox(),
    fab.boundingBox(),
  ]);

  expect(tabBarBox).not.toBeNull();
  expect(fabBox).not.toBeNull();

  if (!tabBarBox || !fabBox) {
    return;
  }

  expect(fabBox.y + fabBox.height).toBeLessThanOrEqual(tabBarBox.y);
}

test.describe('mobile home tab in shell', () => {
  test('renders home screen inside the shell and keeps the tab bar visible', async ({ page }) => {
    await gotoMobile(page, {
      path: '/',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await waitForHomeReady(page);
    await expect(page).toHaveURL(/\/($|\?)/);

    // Home-screen content rendered inside the shell content region.
    await expect(page.getByText('No torrents yet')).toBeVisible();
    // Empty-state action button (distinct from the floating "Add Torrent" FAB).
    const emptyStateAddButton = page.getByRole('button', {
      name: 'Add torrent',
      exact: true,
    });
    await expect(emptyStateAddButton).toBeVisible();
    // Empty-state "Add torrent" button consumes the shared `Button` primitive
    // with size="sm"; the mobile density path applies `min-h-11` so the
    // call-to-action reaches the comfortable touch-target baseline.
    await expectMinTouchTarget(emptyStateAddButton);

    // Home-header icon buttons (Search / Sort / Filters) all
    // consume the local `IconButton` that now resolves to
    // `HEADER_ICON_BUTTON_SIZE_CLASSES.mobile` (h-11 w-11). The Search
    // entry is checked here as a representative header touch target; the
    // other header icons share the same implementation.
    const homeSearchButton = page.getByRole('button', { name: 'Search' });
    await expect(homeSearchButton).toBeVisible();
    await expectMinTouchTarget(homeSearchButton);

    // Persistent tab bar still anchored to the shell.
    await expectTabBarVisible(page);
    await expectFabAboveTabBar(page);
  });

  test('tab bar persists across in-shell navigation between all four tabs', async ({ page }) => {
    await gotoMobile(page, {
      path: '/',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await waitForHomeReady(page);
    await expectTabBarVisible(page);

    // Move to the Search tab via the shell tab bar.
    await page.getByRole('navigation').getByRole('link', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/search/);
    await expect(page.getByText('Find torrents', { exact: true })).toBeVisible();
    await expectTabBarVisible(page);

    // Move to the RSS tab.
    await page.getByRole('navigation').getByRole('link', { name: 'RSS' }).click();
    await expect(page).toHaveURL(/\/rss/);
    await expect(page.getByText('RSS Feeds').first()).toBeVisible();
    await expectTabBarVisible(page);

    // Move to the Settings tab.
    await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(page.getByText('Settings').first()).toBeVisible();
    await expectTabBarVisible(page);

    // Return to the home (Torrents) tab.
    await page.getByRole('navigation').getByRole('link', { name: 'Torrents' }).click();
    await expect(page).toHaveURL(/\/($|\?)/);
    await expect(page.getByText('No torrents yet')).toBeVisible();
    await expectTabBarVisible(page);
  });
});

test('home and detail send the confirmed deletion with the opening session', async ({ page }) => {
  await gotoMobile(page, { scenario: 'small-100' });
  const first = createTorrent(99);
  const second = createTorrent(98);
  const remove = page.getByRole('button', { name: 'Delete', exact: true });

  await page.getByText(first.name, { exact: true }).first().click({ button: 'right' });
  await remove.click();
  await page.getByRole('button', { name: 'Delete torrent only' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByText(second.name, { exact: true }).first().click();
  await remove.click();
  await page.getByRole('button', { name: 'Delete torrent and files' }).click();
  await waitForHomeReady(page);

  const deletes = (await readRecordedCalls(page)).filter(call => call.name === 'torrents.delete');
  expect(deletes.map(call => call.args)).toEqual([[[first.hash], false, 1], [[second.hash], true, 1]]);
});

test('HTTP sources and trackers retain failed input and close after retry', async ({ page }) => {
  await gotoMobile(page, { scenario: 'small-100', appScenario: 'connected' });
  await waitForHomeReady(page);
  await page.getByText('Torrent 100', { exact: true }).first().click();
  await page.getByRole('tab', { name: 'HTTP Sources' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const input = page.getByPlaceholder('https://example.com/file');
  const submit = page.getByRole('button', { name: 'Add HTTP Sources' });
  const urls = 'https://a.example/file\n https://b.example/file';
  await input.fill(', ,');
  await submit.click();
  await expect(input).toHaveValue(', ,');
  await input.fill(urls);
  await failNextMutation(page, 'torrents.addWebSeeds', 'Source rejected');
  await submit.click();
  await expect(page.getByText('Torrent action failed. Try again.')).toBeVisible();
  await expect(input).toHaveValue(urls);
  await submit.click();
  await expect(input).toBeHidden();
  const calls = (await readRecordedCalls(page)).filter((call) => call.name === 'torrents.addWebSeeds');
  expect(calls).toHaveLength(2);
  const hash = new URL(page.url()).pathname.split('/').pop();
  expect(calls[1].args).toEqual([hash, 'https://a.example/file|https://b.example/file']);

  await page.getByRole('tab', { name: 'Trackers' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const tracker = page.getByPlaceholder('https://tracker.example.com:443/announce');
  const addTrackers = page.getByRole('button', { name: 'Add Trackers' });
  const trackerUrl = 'https://tracker.example/announce';
  await tracker.fill(trackerUrl);
  await failNextMutation(page, 'torrents.addTrackers', 'Network error');
  await addTrackers.click();
  await expect(page.getByText('Cannot reach the server. Check the address and your network connection.')).toBeVisible();
  await expect(tracker).toHaveValue(trackerUrl);
  await addTrackers.click();
  await expect(tracker).toBeHidden();
  const trackerCalls = (await readRecordedCalls(page)).filter((call) => call.name === 'torrents.addTrackers');
  expect(trackerCalls).toHaveLength(2);
  expect(trackerCalls[1].args).toEqual([hash, trackerUrl]);
});

test('peer contribution scrolls into view at 320px and is hidden on legacy servers', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  for (const path of ['/', '/?mockLegacyPeerContribution=1']) {
    await gotoMobile(page, { scenario: 'small-100', path });
    await page.getByText('Torrent 100', { exact: true }).first().click();
    await page.getByRole('tab', { name: 'Peers' }).click();
    await expect(page.getByRole('cell', { name: '192.0.2.1' })).toBeVisible();
    const header = page.getByRole('columnheader', { name: /Contribution/ });
    if (path === '/') {
      const table = page.getByRole('table').filter({ has: header });
      await expect(header).not.toBeInViewport();
      await header.scrollIntoViewIfNeeded();
      await expect(header).toBeInViewport({ ratio: 1 });
      expect(await table.evaluate((element) => element.parentElement?.scrollLeft)).toBeGreaterThan(0);
      await header.click();
      const cells = table.locator('tbody td:nth-last-child(2)');
      await expect(cells).toHaveText(['125.0%', '0.0%', '—']);
    } else {
      await expect(header).toHaveCount(0);
    }
  }
});

test('torrent comment retains rejected text, refreshes as plain text and can be cleared', async ({ page }) => {
  await gotoMobile(page, { scenario: 'small-100' });
  const row = page.getByText('Torrent 100', { exact: true }).first();
  await row.click();
  const edit = page.getByRole('button', { name: 'Edit comment' });
  const input = page.getByRole('textbox', { name: 'Comment' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const writes = async () => (await readRecordedCalls(page)).filter(call => call.name === 'torrents.setComment');
  await edit.click();
  const hash = new URL(page.url()).pathname.split('/').pop();
  await expect(input).toHaveValue('taurent mobile mock fixture');
  await input.fill('discard');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(input).toBeHidden();
  expect(await writes()).toHaveLength(0);

  await edit.click();
  const comment = '  雪 & = + % #\n<b>text</b>  ';
  await input.fill(comment);
  await failNextMutation(page, 'torrents.setComment', 'Rejected');
  await save.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue(comment);
  await save.click();
  await expect(input).toBeHidden();
  const saved = page.getByText(comment, { exact: true });
  await expect(saved).toBeVisible();
  expect(await saved.textContent()).toBe(comment);
  await edit.click();
  await expect(input).toHaveValue(comment);
  await input.fill('');
  await save.click();
  await expect(input).toBeHidden();
  await expect(saved).toBeHidden();
  expect((await writes()).map(call => call.args)).toEqual([[hash, comment, 1], [hash, comment, 1], [hash, '', 1]]);
  await edit.click();
  await expect(input).toHaveValue('');

  await gotoMobile(page, { scenario: 'small-100', path: '/?mockLegacyTorrentComments=1' });
  await row.click();
  await expect(page.getByText('taurent mobile mock fixture')).toBeVisible();
  await expect(edit).toHaveCount(0);
});
