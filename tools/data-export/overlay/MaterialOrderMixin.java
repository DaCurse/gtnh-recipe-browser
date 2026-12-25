package com.github.dcysteine.nesql.exporter.mixins;

import gtPlusPlus.core.material.Material;
import java.util.HashSet;
import java.util.LinkedHashSet;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** Keeps the materials of GT++ in their order. BartWorks registers the rods they lack in it. */
@Mixin(value = Material.class, remap = false)
public abstract class MaterialOrderMixin {

  @Redirect(method = "<clinit>", at = @At(value = "NEW", target = "()Ljava/util/HashSet;"))
  private static HashSet<Object> nesql$ordered() {
    return new LinkedHashSet<>();
  }
}
