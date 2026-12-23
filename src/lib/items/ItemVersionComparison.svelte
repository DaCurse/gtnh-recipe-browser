<script lang="ts">
  import VersionComparison from '../comparison/VersionComparison.svelte';
  import { DatasetRepository } from '../dataset/dataset';
  import CatalogTooltipContent from '../tooltips/CatalogTooltipContent.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import { otherItemIds } from './itemSpellings';
  import type { CatalogEntry } from '../types';

  let { id, repository }: { id: string; repository: DatasetRepository } = $props();

  async function loadVersions() {
    return (await DatasetRepository.availableVersions()).map((version) => ({
      id: version.datasetId,
      label: version.gtnhVersion,
    }));
  }

  async function loadEntry(
    datasetId: string,
    signal: AbortSignal,
    report: (percent: number) => void,
  ) {
    const load = (entryId: string) =>
      DatasetRepository.comparisonEntry(datasetId, entryId, repository, report, signal);
    const entry = await load(id);
    if (entry) return entry;
    for (const other of await otherItemIds(id, repository.catalogEntriesById)) {
      const same = await load(other);
      if (same) return same;
    }
    return undefined;
  }
</script>

<VersionComparison
  subject="item"
  iconOnly
  current={{ id: repository.datasetId, label: repository.gtnhVersion }}
  {loadVersions}
  {loadEntry}
>
  {#snippet preview(entry: CatalogEntry)}
    <ItemIcon {entry} size={64} />
    <CatalogTooltipContent
      entry={{ ...entry, hasSubtypes: repository.catalogEntriesById.get(id)?.hasSubtypes }}
    />
  {/snippet}
</VersionComparison>
