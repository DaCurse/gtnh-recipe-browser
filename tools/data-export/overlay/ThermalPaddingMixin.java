package com.github.dcysteine.nesql.exporter.mixins;

import net.minecraft.client.entity.EntityClientPlayerMP;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** Thermal armor fades in and out with the player's age, so it is drawn at its brightest. */
@Mixin(
  targets = {
    "micdoodle8.mods.galacticraft.planets.asteroids.client.render.item.ItemRendererThermalArmor",
    "galaxyspace.core.render.item.ItemRendererThermalPaddingT2",
  },
  remap = false
)
public abstract class ThermalPaddingMixin {

  @Redirect(
    method = "renderThermalArmor",
    at = @At(
      value = "FIELD",
      target = "Lnet/minecraft/client/entity/EntityClientPlayerMP;field_70173_aa:I"
    )
  )
  private static int nesql$brightest(EntityClientPlayerMP player) {
    return 0;
  }
}
