package com.github.dcysteine.nesql.exporter.mixins;

import java.util.Calendar;
import java.util.Random;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Coerce;
import org.spongepowered.asm.mixin.injection.Redirect;

/** CropsNH picks one of several pictures when the game starts, and others on two days a year. */
@Mixin(
  targets = "com.gtnewhorizon.cropsnh.farming.materialleaf.PyrolusiumLeafVariant",
  remap = false
)
public abstract class PyrolusiumLeafMixin {

  @Redirect(
    method = "<init>",
    at = @At(value = "INVOKE", target = "Lcom/gtnewhorizon/cropsnh/utility/XSTR;nextInt(I)I")
  )
  private int nesql$first(@Coerce Random random, int pictures) {
    return 0;
  }

  @Redirect(method = "<init>", at = @At(value = "INVOKE", target = "Ljava/util/Calendar;get(I)I"))
  private int nesql$ordinaryDay(Calendar calendar, int field) {
    return 0;
  }
}
