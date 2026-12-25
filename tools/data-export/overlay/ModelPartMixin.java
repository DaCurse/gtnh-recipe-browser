package com.github.dcysteine.nesql.exporter.mixins;

import com.github.dcysteine.nesql.exporter.main.SpecialModels;
import net.minecraft.client.model.ModelRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Records the parts of models for multiblocks. */
@Mixin(value = ModelRenderer.class, remap = false, priority = 2000)
public abstract class ModelPartMixin {

  @Inject(method = "func_78785_a", at = @At("HEAD"), cancellable = true)
  private void nesql$record(float scale, CallbackInfo info) {
    if (!SpecialModels.recording()) return;
    SpecialModels.part((ModelRenderer) (Object) this, scale);
    info.cancel();
  }
}
