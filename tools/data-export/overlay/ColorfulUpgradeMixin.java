package com.github.dcysteine.nesql.exporter.mixins;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** The colorful upgrade gets its color from the time and the stack's place in memory. */
@Mixin(targets = "pl.asie.computronics.item.ItemOpenComputers", remap = false)
public abstract class ColorfulUpgradeMixin {

  @Redirect(
    method = "func_82790_a",
    at = @At(value = "INVOKE", target = "Ljava/lang/Object;hashCode()I")
  )
  private int nesql$nowhere(Object stack) {
    return 0;
  }
}
