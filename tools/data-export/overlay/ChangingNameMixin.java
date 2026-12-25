package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Random;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The QED's name stands for something else each second, Quantum Bread may be sliced, and Oven Gloves
 * hold different things.
 */
@Mixin(
  targets = {
    "com.rwtema.extrautils.item.ItemBlockQED",
    "com.dreammaster.item.food.QuantumBread",
    "com.dreammaster.item.baubles.OvenGlove",
  },
  remap = false
)
public abstract class ChangingNameMixin {

  @Redirect(
    method = { "func_77667_c", "func_77653_i" },
    at = @At(value = "INVOKE", target = "Ljava/util/Random;nextInt(I)I")
  )
  private int nesql$first(Random random, int names) {
    return 0;
  }
}
