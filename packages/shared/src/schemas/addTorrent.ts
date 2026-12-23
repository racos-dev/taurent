export const validateMagnetLink = (uri: string): boolean => {
  return uri.startsWith('magnet:?') || uri.startsWith('http://') || uri.startsWith('https://');
};
