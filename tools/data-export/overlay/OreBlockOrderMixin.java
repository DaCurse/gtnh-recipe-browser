package com.github.dcysteine.nesql.exporter.mixins;

import gregtech.api.util.GTStructureUtility;
import java.util.HashMap;
import java.util.LinkedHashMap;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Keeps the blocks of an ore dictionary name in their order. Multiblocks that
 * take any planks sort them by their place in memory, so each start of the
 * game built them from others.
 */
@Mixin(value = GTStructureUtility.class, remap = false)
public abstract class OreBlockOrderMixin {

  @Redirect(method = "ofOreDictBlockMap", at = @At(value = "NEW", target = "()Ljava/util/HashMap;"))
  private static HashMap<Object, Object> nesql$ordered() {
    return new LinkedHashMap<>();
  }
}
