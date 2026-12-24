package com.github.dcysteine.nesql.exporter.mixins;

import gtPlusPlus.xmod.gregtech.common.tileentities.machines.multi.processing.MTEIndustrialForgeHammerLegacy;
import java.util.HashMap;
import java.util.LinkedHashMap;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Keeps the Industrial Sledgehammer's anvils in their order. Two have the same
 * tier, and their place in memory decided which one came first.
 */
@Mixin(value = MTEIndustrialForgeHammerLegacy.class, remap = false)
public abstract class AnvilOrderMixin {

  @Redirect(
    method = "getStructureDefinition",
    at = @At(value = "NEW", target = "()Ljava/util/HashMap;")
  )
  private HashMap<Object, Object> nesql$ordered() {
    return new LinkedHashMap<>();
  }
}
