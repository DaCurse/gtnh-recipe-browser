package com.github.dcysteine.nesql.exporter.mixins;

import com.github.dcysteine.nesql.exporter.util.LetterWidths;
import net.minecraft.client.gui.FontRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Packages and Enderios make a font renderer of their own when they are drawn. */
@Mixin(
  targets = {
    "buildcraft.silicon.render.PackageFontRenderer",
    "crazypants.enderio.item.ItemEnderFood$SpecialFont",
  },
  remap = false
)
public abstract class OwnFontMixin {

  @Inject(method = "<init>", at = @At("RETURN"))
  private void nesql$widths(CallbackInfo info) {
    LetterWidths.share((FontRenderer) (Object) this);
  }
}
