/** Builds the app's item list from a dataset as the pack builder writes it. */
import { gunzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import {
  assembleCatalog,
  prepareCatalogEntries,
  unpackBootstrapGood,
} from '../../src/lib/catalog/catalogBootstrap';
import type { PreparedCatalog } from '../../src/lib/catalog/preparedCatalogCache';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedCatalogGoods,
  PackedCatalogGoodsSearch,
  PackedCatalogMetadata,
} from '../../src/lib/dataset/datasetSchema';
import type { CatalogOrder } from '../../src/lib/dataset/store/storeFormat';

type CatalogFile = PackedCatalogGoods | PackedCatalogGoodsSearch | PackedCatalogMetadata;

export async function preparePackCatalog(
  manifest: DatasetManifest,
  manifestUrl: string,
  readAsset: (asset: DatasetAsset) => Promise<Uint8Array>,
  order?: CatalogOrder,
): Promise<PreparedCatalog> {
  const files = await Promise.all(
    manifest.catalogAssets.map(async (asset) => {
      const bytes = await readAsset(asset);
      const file = decode(asset.encoding === 'gzip' ? gunzipSync(bytes) : bytes) as CatalogFile;
      if (
        file.schemaVersion !== 6 ||
        file.kind !== asset.role ||
        file.logicalId !== asset.logicalId ||
        ('prefix' in file ? file.prefix : undefined) !== asset.prefix
      )
        throw new Error(`${asset.id}: not the file that the manifest describes`);
      return file;
    }),
  );
  const tooltips = new Map(
    files.flatMap((file) =>
      file.kind === 'goodsSearch' ? file.tooltips.map(({ id, text }) => [id, text] as const) : [],
    ),
  );
  const goods = files.flatMap((file) =>
    file.kind === 'goods'
      ? file.goods.map((value) => {
          const tooltip = tooltips.get(value.tooltipId ?? '');
          if (value.tooltipId && tooltip === undefined)
            throw new Error(`${value.id}: missing search tooltip`);
          return unpackBootstrapGood(value, tooltip ?? null);
        })
      : [],
  );
  const metadata = files.filter(
    (file): file is PackedCatalogMetadata => file.kind !== 'goods' && file.kind !== 'goodsSearch',
  );
  const catalog = assembleCatalog(manifest.datasetId, goods, metadata);
  return prepareCatalogEntries(manifest, manifestUrl, catalog, order);
}
