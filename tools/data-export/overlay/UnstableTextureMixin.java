package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Random;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Coerce;
import org.spongepowered.asm.mixin.injection.Redirect;

/** Extra Utilities makes the texture of molten unstable ingots with a little noise. */
@Mixin(targets = "com.rwtema.extrautils.texture.TextureUnstableLava", remap = false)
public abstract class UnstableTextureMixin {

  @Unique
  private final Random nesql$noise = new Random(187);

  @Redirect(
    method = "processImage",
    at = @At(value = "INVOKE", target = "Lcom/rwtema/extrautils/helper/XURandom;nextInt(I)I")
  )
  private int nesql$sameNoise(@Coerce Random random, int bound) {
    return nesql$noise.nextInt(bound);
  }
}
