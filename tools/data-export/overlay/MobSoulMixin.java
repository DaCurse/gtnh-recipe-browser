package com.github.dcysteine.nesql.exporter.mixins;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** The mob of a Draconic mob soul turns around. At the moment of the icons it shows its back. */
@Mixin(
  targets = "com.brandon3055.draconicevolution.client.render.item.RenderMobSoul",
  remap = false
)
public abstract class MobSoulMixin {

  @Inject(method = "getRotationAngle", at = @At("HEAD"), cancellable = true)
  private static void nesql$front(CallbackInfoReturnable<Float> info) {
    info.setReturnValue(150f);
  }
}
