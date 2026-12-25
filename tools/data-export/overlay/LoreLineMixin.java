package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Collection;
import java.util.Random;
import net.minecraft.util.WeightedRandom;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** Some machines have a line in their tooltip that GTNHLib picks when the game starts. */
@Mixin(targets = "com.gtnewhorizon.gtnhlib.client.tooltip.LoreHandler", remap = false)
public abstract class LoreLineMixin {

  @Redirect(
    method = "getRandomLine",
    at = @At(
      value = "INVOKE",
      target = "Lnet/minecraft/util/WeightedRandom;func_76271_a(Ljava/util/Random;Ljava/util/Collection;)Lnet/minecraft/util/WeightedRandom$Item;"
    )
  )
  private static WeightedRandom.Item nesql$first(Random random, Collection<?> lines) {
    return (WeightedRandom.Item) lines.iterator().next();
  }
}
