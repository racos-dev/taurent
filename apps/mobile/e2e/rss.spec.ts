import { expect, test } from '@playwright/test';
import { gotoMobile } from './helpers/mobile';

// Tab labels rendered by MobileShell's bottom tab bar. The tab bar must
// remain visible regardless of which shell-backed tab is active.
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

test.describe('mobile rss screen in shell', () => {
  test('renders RSS screen inside the shell and keeps the tab bar visible', async ({ page }) => {
    await gotoMobile(page, {
      path: '/rss',
      appScenario: 'connected',
      scenario: 'empty',
    });

    await expect(page).toHaveURL(/\/rss/);

    // Screen-specific content rendered inside the shell content region.
    await expect(page.getByText('RSS Feeds').first()).toBeVisible();

    // The shared mobile `ScreenHeader` subtitle slot (T170.1) is the only
    // place the RSS screen exposes its counts helper text. Asserting the
    // counts subtitle here locks in the new shared subtitle contract for
    // this flow so a regression to title-only mobile headers is caught.
    await expect(
      page.getByText(/0 feeds, 0 rules/, { exact: true }),
    ).toBeVisible();

    // The shared mobile `ScreenHeader` back button is the unified back
    // affordance introduced by T170 — every migrated mobile screen routes
    // through the same `arrow-left` button with `aria-label="Back"` and
    // the HEADER_ICON_BUTTON_SIZE_CLASSES.mobile (h-11 w-11) hit-area.
    const headerBack = page.getByRole('button', { name: 'Back' });
    await expect(headerBack).toBeVisible();
    await expectMinTouchTarget(headerBack);

    // Persistent tab bar still anchored to the shell. Each tab item is
    // expected to reach the new 44px touch target baseline.
    const tabBar = page.getByRole('navigation');
    await expect(tabBar).toBeVisible();
    for (const label of TAB_LABELS) {
      const link = tabBar.getByRole('link', { name: label });
      await expect(link).toBeVisible();
      await expectMinTouchTarget(link);
    }
  });
});

test('creates, edits, renames and clones an RSS rule, keeping the editor open on failure', async ({ page }) => {
  await gotoMobile(page, { path: '/rss', appScenario: 'connected', scenario: 'empty' });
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
  await expectMinTouchTarget(clone);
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
