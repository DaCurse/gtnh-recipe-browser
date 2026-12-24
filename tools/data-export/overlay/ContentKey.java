package com.github.dcysteine.nesql.exporter.main;

import com.gtnewhorizon.structurelib.structure.IStructureElement;
import gregtech.api.util.HatchElementBuilder;
import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.block.Block;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;

/**
 * Tells whether two structure elements do the same, by comparing what they hold.
 *
 * <p>Some multiblocks build their definition anew for every setting. Elements,
 * lambdas and anonymous classes are equal when they are of one class and hold
 * equal values. Anything else is only equal to itself, so a doubt never makes
 * two elements the same.
 */
final class ContentKey {

  private static final int DEPTH = 24;
  private static final Map<Class<?>, Field[]> FIELDS = new IdentityHashMap<>();
  private static boolean changeable;

  /** Equal to itself only. */
  private static final class Same {

    private final Object value;

    Same(Object value) {
      this.value = value;
    }

    @Override
    public boolean equals(Object other) {
      return other instanceof Same && ((Same) other).value == value;
    }

    @Override
    public int hashCode() {
      return System.identityHashCode(value);
    }
  }

  private ContentKey() {}

  static Object of(Object value) {
    return of(value, DEPTH);
  }

  /** Null if the value holds anything that could change, such as a machine. */
  static Object ofData(Object value) {
    changeable = false;
    Object key = of(value, DEPTH);
    return changeable ? null : key;
  }

  private static Same same(Object value) {
    if (!(value instanceof Item) && !(value instanceof Block)) changeable = true;
    return new Same(value);
  }

  private static Object of(Object value, int depth) {
    if (
      value == null ||
      value instanceof String ||
      value instanceof Number ||
      value instanceof Boolean ||
      value instanceof Character ||
      value instanceof Enum ||
      value instanceof Class
    ) return value;
    if (depth == 0) return same(value);
    List<Object> parts = new ArrayList<>();
    parts.add(value.getClass());
    if (value instanceof ItemStack) {
      ItemStack stack = (ItemStack) value;
      parts.addAll(
        Arrays.asList(
          new Same(stack.getItem()),
          stack.getItemDamage(),
          stack.stackSize,
          String.valueOf(stack.getTagCompound())
        )
      );
    } else if (value.getClass().isArray()) {
      for (int i = 0; i < Array.getLength(value); i++) parts.add(
        of(Array.get(value, i), depth - 1)
      );
    } else if (value instanceof Collection) {
      for (Object entry : (Collection<?>) value) parts.add(of(entry, depth - 1));
    } else if (value instanceof Map.Entry) {
      parts.add(of(((Map.Entry<?, ?>) value).getKey(), depth - 1));
      parts.add(of(((Map.Entry<?, ?>) value).getValue(), depth - 1));
    } else if (value instanceof Map) {
      for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
        parts.add(of(entry.getKey(), depth - 1));
        parts.add(of(entry.getValue(), depth - 1));
      }
    } else if (isCode(value)) {
      try {
        for (Field field : fields(value.getClass())) parts.add(of(field.get(value), depth - 1));
      } catch (Exception | LinkageError error) {
        return same(value);
      }
    } else return same(value);
    return parts;
  }

  /** Whether it is behavior with captured values, not a thing of the game. */
  private static boolean isCode(Object value) {
    Class<?> type = value.getClass();
    return (
      type.isSynthetic() ||
      type.isAnonymousClass() ||
      type.getName().contains("$$Lambda") ||
      value instanceof HatchElementBuilder ||
      (value instanceof IStructureElement &&
        type.getName().startsWith("com.gtnewhorizon.structurelib."))
    );
  }

  private static Field[] fields(Class<?> type) {
    Field[] known = FIELDS.get(type);
    if (known != null) return known;
    List<Field> fields = new ArrayList<>();
    for (
      Class<?> at = type;
      at != null && at != Object.class;
      at = at.getSuperclass()
    ) for (Field field : at.getDeclaredFields()) {
      if (Modifier.isStatic(field.getModifiers())) continue;
      field.setAccessible(true);
      fields.add(field);
    }
    known = fields.toArray(new Field[0]);
    FIELDS.put(type, known);
    return known;
  }
}
