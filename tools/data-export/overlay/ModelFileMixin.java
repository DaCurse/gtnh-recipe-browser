package com.github.dcysteine.nesql.exporter.mixins;

import com.github.dcysteine.nesql.exporter.main.SpecialModels;
import net.minecraftforge.client.model.obj.WavefrontObject;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Records models from files for multiblocks. Angelica changes some methods, so this comes later. */
@Mixin(value = WavefrontObject.class, remap = false, priority = 2000)
public abstract class ModelFileMixin {

  private void nesql$record(CallbackInfo info, boolean named, String... names) {
    if (!SpecialModels.recording()) return;
    SpecialModels.groups(((WavefrontObject) (Object) this).groupObjects, named, names);
    info.cancel();
  }

  @Inject(method = "renderAll", at = @At("HEAD"), cancellable = true)
  private void nesql$all(CallbackInfo info) {
    nesql$record(info, false);
  }

  @Inject(method = "renderPart", at = @At("HEAD"), cancellable = true)
  private void nesql$part(String part, CallbackInfo info) {
    nesql$record(info, true, part);
  }

  @Inject(method = "renderOnly", at = @At("HEAD"), cancellable = true)
  private void nesql$only(String[] parts, CallbackInfo info) {
    nesql$record(info, true, parts);
  }

  @Inject(method = "renderAllExcept", at = @At("HEAD"), cancellable = true)
  private void nesql$allExcept(String[] parts, CallbackInfo info) {
    nesql$record(info, false, parts);
  }
}
