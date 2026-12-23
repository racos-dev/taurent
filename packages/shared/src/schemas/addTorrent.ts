import { z } from 'zod';

export const AddTorrentModeEnum = z.enum(['file', 'magnet']);
export type AddTorrentMode = z.infer<typeof AddTorrentModeEnum>;

export const validateMagnetLink = (uri: string): boolean => {
  return uri.startsWith('magnet:?') || uri.startsWith('http://') || uri.startsWith('https://');
};
