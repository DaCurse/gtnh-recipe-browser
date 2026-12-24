package com.github.dcysteine.nesql.exporter.mixins;

import blockrenderer6343.client.utils.BRUtil;
import com.github.dcysteine.nesql.exporter.main.CandidateTooltips;
import java.util.List;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** The preview asks for the same tooltips again for every pair of items it compares. */
@Mixin(value = BRUtil.class, remap = false)
public abstract class CandidateTooltipMixin {

  @Redirect(
    method = "scanCandidates",
    at = @At(
      value = "INVOKE",
      target = "Lnet/minecraft/item/ItemStack;func_82840_a(Lnet/minecraft/entity/player/EntityPlayer;Z)Ljava/util/List;"
    )
  )
  private static List<?> nesql$tooltip(ItemStack stack, EntityPlayer player, boolean advanced) {
    return CandidateTooltips.of(stack, player, advanced);
  }
}
