package com.github.dcysteine.nesql.exporter.mixins;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** NEI recipe handlers start their moving slots at the first of the items that take turns. */
@Mixin(targets = "codechicken.nei.recipe.TemplateRecipeHandler", remap = false)
public abstract class HandlerTimeMixin {

  @Redirect(
    method = "<init>",
    at = @At(value = "INVOKE", target = "Ljava/lang/System;currentTimeMillis()J")
  )
  private long nesql$beginning() {
    return 0;
  }
}
