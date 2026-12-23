import type { DatasetManifest } from './datasetSchema';

type SharedPrefixFamily = 'goods' | 'oreDictionaries' | 'recipeTypes' | 'specialViews';

export function sharedPrefixIsPublished(
  manifest: DatasetManifest,
  family: SharedPrefixFamily,
  namespace: string,
  prefix: unknown,
): boolean {
  if (typeof prefix !== 'string') return false;
  const prefixes = manifest.sharedLayout?.prefixes;
  if (!prefixes) return false;
  const list =
    family === 'recipeTypes' || family === 'specialViews'
      ? prefixes[family]?.[namespace]
      : prefixes[family];
  return Array.isArray(list) && list.includes(prefix);
}
