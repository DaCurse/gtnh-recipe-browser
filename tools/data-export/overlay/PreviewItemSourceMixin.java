package com.github.dcysteine.nesql.exporter.mixins;

import blockrenderer6343.api.utils.CreativeItemSource;
import com.github.dcysteine.nesql.exporter.main.FailedSearches;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Predicate;
import net.minecraft.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Where the preview gets its items from, which is NEI's whole list. */
@Mixin(value = CreativeItemSource.class, remap = false)
public abstract class PreviewItemSourceMixin {

  /**
   * Keeps the items that fit a block in NEI's order. The preview sorts them by
   * their place in memory, so each run listed and picked others.
   */
  @Redirect(
    method = "takeEverythingMatches",
    at = @At(value = "NEW", target = "()Ljava/util/HashMap;")
  )
  private HashMap<Object, Object> nesql$ordered() {
    return new LinkedHashMap<>();
  }

  /** A block without an item looks through the whole list again every time. */
  @Inject(method = "take", at = @At("HEAD"), cancellable = true)
  private void nesql$skipKnown(
    Predicate<ItemStack> predicate,
    boolean simulate,
    int count,
    CallbackInfoReturnable<Map<ItemStack, Integer>> result
  ) {
    if (FailedSearches.isKnown(predicate)) result.setReturnValue(new HashMap<>());
  }

  @Inject(method = "take", at = @At("RETURN"))
  private void nesql$remember(
    Predicate<ItemStack> predicate,
    boolean simulate,
    int count,
    CallbackInfoReturnable<Map<ItemStack, Integer>> result
  ) {
    FailedSearches.finished(result.getReturnValue().isEmpty());
  }
}
