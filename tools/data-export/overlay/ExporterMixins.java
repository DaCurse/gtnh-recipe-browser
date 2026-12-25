package com.github.dcysteine.nesql.exporter.main;

import com.gtnewhorizon.gtnhmixins.ILateMixinLoader;
import com.gtnewhorizon.gtnhmixins.LateMixin;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

/** Registers the exporter's changes to other mods. */
@LateMixin
public final class ExporterMixins implements ILateMixinLoader {

  @Override
  public String getMixinConfig() {
    return "mixins.nesql.late.json";
  }

  @Override
  public List<String> getMixins(Set<String> loadedMods) {
    return Arrays.asList(
      "AnvilOrderMixin",
      "AnyFlowerMixin",
      "AspectRecipeScanMixin",
      "CandidateTooltipMixin",
      "ChangingNameMixin",
      "ChestHolidayMixin",
      "ColorfulUpgradeMixin",
      "HandlerTimeMixin",
      "ItemOrderMixin",
      "LoreLineMixin",
      "MaterialOrderMixin",
      "MobSoulMixin",
      "ModelFileMixin",
      "ModelPartMixin",
      "OreBlockOrderMixin",
      "OwnFontMixin",
      "PreviewItemSourceMixin",
      "PrimalCharmMixin",
      "PyrolusiumLeafMixin",
      "TextureSetOrderMixin",
      "ThermalPaddingMixin",
      "UnstableTextureMixin",
      "UpgradeOrderMixin"
    );
  }
}
