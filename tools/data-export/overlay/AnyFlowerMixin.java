package com.github.dcysteine.nesql.exporter.mixins;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.Constant;
import org.spongepowered.asm.mixin.injection.ModifyConstant;

/** The block that stands for any flower shows the next of 16 every second. This stays at the first. */
@Mixin(targets = "vazkii.botania.common.block.tile.TileEnchanter$StructureLibFlower", remap = false)
public abstract class AnyFlowerMixin {

  @ModifyConstant(method = "func_149691_a", constant = @Constant(intValue = 16))
  private int nesql$onlyFirst(int flowers) {
    return 1;
  }
}
