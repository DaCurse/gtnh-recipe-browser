package com.github.dcysteine.nesql.exporter.mixins;

import gregtech.api.enums.TextureSet;
import gtPlusPlus.core.util.minecraft.MaterialUtils;
import java.util.Comparator;
import java.util.Map;
import java.util.function.ToIntFunction;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * An alloy of GT++ looks like most of its parts. When two looks are equally common, their place in
 * memory decided, so the name decides instead.
 */
@Mixin(value = MaterialUtils.class, remap = false)
public abstract class TextureSetOrderMixin {

  @Redirect(
    method = "getMostCommonTextureSet",
    at = @At(
      value = "INVOKE",
      target = "Ljava/util/Comparator;comparingInt(Ljava/util/function/ToIntFunction;)Ljava/util/Comparator;"
    )
  )
  private static Comparator<Map.Entry<TextureSet, ?>> nesql$byName(
    ToIntFunction<Map.Entry<TextureSet, ?>> count
  ) {
    return Comparator.comparingInt(count).thenComparing(
      look -> look.getKey().mSetName,
      Comparator.reverseOrder()
    );
  }
}
