import type { PackedNeiHandler } from '../dataset/datasetSchema';
import { machineUiAsset } from './machineUi';
import art from './neiHandlerArt.json';

const icons: Record<string, string> = art.icons;

/** The picture NEI draws on a handler's tab when it has one instead of an item. */
export function handlerIconUrl(handler: PackedNeiHandler | undefined): string | undefined {
  const file = handler && icons[`${handler.class}|${handler.name}`];
  return file && machineUiAsset(file);
}
