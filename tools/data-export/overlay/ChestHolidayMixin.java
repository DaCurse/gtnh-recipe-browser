package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Calendar;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** Chests are drawn as presents from 24 to 26 December, so they get another date. */
@Mixin(
  targets = {
    "net.minecraft.client.renderer.tileentity.TileEntityChestRenderer",
    "flaxbeard.thaumicexploration.client.render.TileEntityBoundChestRender",
  },
  remap = false
)
public abstract class ChestHolidayMixin {

  @Redirect(
    method = { "<init>", "renderBoundChest", "renderBoundChestFrame", "renderBoundChestSeal" },
    at = @At(value = "INVOKE", target = "Ljava/util/Calendar;getInstance()Ljava/util/Calendar;")
  )
  private static Calendar nesql$ordinaryDay() {
    Calendar day = Calendar.getInstance();
    day.set(Calendar.DAY_OF_MONTH, 1);
    return day;
  }
}
