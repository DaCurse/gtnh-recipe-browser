package com.github.dcysteine.nesql.exporter.mixins;

import java.util.HashMap;
import java.util.LinkedHashMap;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Keeps lists in their order that these mods sort by the place of an object in memory. They
 * register their items in it, so the items got other numbers in each start of the game.
 */
@Mixin(
  targets = {
    "thaumic.tinkerer.common.registry.TTRegistry",
    "ganymedes01.ironchestminecarts.minecarts.EntityMinecartIronChestAbstract",
  },
  remap = false
)
public abstract class ItemOrderMixin {

  @Redirect(
    method = { "<init>", "<clinit>" },
    at = @At(value = "NEW", target = "()Ljava/util/HashMap;")
  )
  private static HashMap<Object, Object> nesql$ordered() {
    return new LinkedHashMap<>();
  }
}
