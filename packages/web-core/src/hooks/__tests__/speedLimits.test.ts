import { describe, expect, it, vi } from 'vitest';
import { setSpeedLimitsViaTransfer, speedLimitPreferences } from '../useTransfer';

function transferApi() {
  return {
    setDownloadLimit: vi.fn(async (_limit: number) => {}),
    setUploadLimit: vi.fn(async (_limit: number) => {}),
    setPreferences: vi.fn(async (_prefs: Record<string, number>) => {}),
  };
}

describe('global speed limits', () => {
  it('pairs normal or alternative preference keys, keeping 0 as unlimited', () => {
    expect(speedLimitPreferences({ download: 0, upload: 2048 }, false)).toEqual({ dl_limit: 0, up_limit: 2048 });
    expect(speedLimitPreferences({ download: 2048, upload: 0 }, true)).toEqual({ alt_dl_limit: 2048, alt_up_limit: 0 });
  });

  it.each([
    [{ download: 0 }, { alt_dl_limit: 0 }],
    [{ upload: 1024 }, { alt_up_limit: 1024 }],
  ])('writes one alternative direction %o through preferences only', async (limits, prefs) => {
    const api = transferApi();
    await setSpeedLimitsViaTransfer(limits, true, api);

    expect(api.setPreferences).toHaveBeenCalledExactlyOnceWith(prefs);
    expect(api.setDownloadLimit).not.toHaveBeenCalled();
    expect(api.setUploadLimit).not.toHaveBeenCalled();
  });

  it('writes only the given normal direction through the transfer endpoint', async () => {
    const api = transferApi();
    await setSpeedLimitsViaTransfer({ download: 0 }, false, api);

    expect(api.setDownloadLimit).toHaveBeenCalledExactlyOnceWith(0);
    expect(api.setUploadLimit).not.toHaveBeenCalled();
    expect(api.setPreferences).not.toHaveBeenCalled();
  });

  it('rejects when one of the paired transfer writes fails', async () => {
    const api = transferApi();
    api.setUploadLimit.mockRejectedValueOnce(new Error('upload failed'));

    await expect(setSpeedLimitsViaTransfer({ download: 1, upload: 2 }, false, api)).rejects.toThrow('upload failed');
    expect(api.setDownloadLimit).toHaveBeenCalledWith(1);
  });
});
