package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Random;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** The Primal Charm says something odd once in a while. Its high numbers say nothing. */
@Mixin(targets = "thaumcraft.common.items.ItemResource", remap = false)
public abstract class PrimalCharmMixin {

  @Redirect(
    method = "func_77624_a",
    at = @At(value = "INVOKE", target = "Ljava/util/Random;nextInt(I)I")
  )
  private int nesql$silent(Random random, int bound) {
    return bound - 1;
  }
}
