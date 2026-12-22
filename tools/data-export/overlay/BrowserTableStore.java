package com.github.dcysteine.nesql.exporter.main;

import com.github.dcysteine.nesql.sql.Identifiable;
import com.github.dcysteine.nesql.sql.Metadata;
import com.github.dcysteine.nesql.sql.Plugin;
import com.github.dcysteine.nesql.sql.base.fluid.Fluid;
import com.github.dcysteine.nesql.sql.base.fluid.FluidGroup;
import com.github.dcysteine.nesql.sql.base.fluid.FluidStack;
import com.github.dcysteine.nesql.sql.base.fluid.FluidStackWithProbability;
import com.github.dcysteine.nesql.sql.base.item.Item;
import com.github.dcysteine.nesql.sql.base.item.ItemGroup;
import com.github.dcysteine.nesql.sql.base.item.ItemStack;
import com.github.dcysteine.nesql.sql.base.item.ItemStackWithProbability;
import com.github.dcysteine.nesql.sql.base.mob.Mob;
import com.github.dcysteine.nesql.sql.base.recipe.Recipe;
import com.github.dcysteine.nesql.sql.base.recipe.RecipeType;
import com.github.dcysteine.nesql.sql.forge.FluidBlock;
import com.github.dcysteine.nesql.sql.forge.FluidContainer;
import com.github.dcysteine.nesql.sql.forge.OreDictionary;
import com.github.dcysteine.nesql.sql.gregtech.GregTechRecipe;
import com.github.dcysteine.nesql.sql.gregtech.GregTechRecipeMetadata;
import com.github.dcysteine.nesql.sql.mobinfo.MobDrop;
import com.github.dcysteine.nesql.sql.mobinfo.MobInfo;
import com.github.dcysteine.nesql.sql.quest.Quest;
import com.github.dcysteine.nesql.sql.quest.QuestLine;
import com.github.dcysteine.nesql.sql.quest.QuestLineEntry;
import com.github.dcysteine.nesql.sql.quest.Reward;
import com.github.dcysteine.nesql.sql.quest.Task;
import com.github.dcysteine.nesql.sql.thaumcraft.Aspect;
import com.github.dcysteine.nesql.sql.thaumcraft.AspectEntry;
import jakarta.persistence.EntityManager;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Keeps NESQL's entities in memory and writes them once as the table script
 * that the format-v5 processor and the browser's Python projections read.
 *
 * <p>Upstream sends every entity through Hibernate into HSQLDB, which then
 * dumps its tables to the same text file; nothing here ever queries that
 * database. The exporter only calls {@code find} and {@code persist}, so a map
 * per entity class replaces it. Table names, column order, row order and value
 * formatting follow HSQLDB's script writer exactly: rows of a table with a
 * primary key are sorted by it, and the rest keep insertion order.
 *
 * <p>Tables that no consumer reads (the denormalised recipe search indexes) are
 * not written.
 */
public final class BrowserTableStore implements InvocationHandler {

  private final Map<Class<?>, Map<Object, Object>> entities = new LinkedHashMap<>();
  private final Thread owner = Thread.currentThread();

  /** The narrow view of this store that the unmodified factories expect. */
  EntityManager entityManager() {
    return (EntityManager) Proxy.newProxyInstance(
      BrowserTableStore.class.getClassLoader(),
      new Class<?>[] { EntityManager.class },
      this
    );
  }

  @Override
  public Object invoke(Object proxy, Method method, Object[] arguments) throws Throwable {
    ExportProgress.tick();
    switch (method.getName()) {
      case "find":
        if (arguments.length == 2) return table((Class<?>) arguments[0]).get(arguments[1]);
        break;
      case "persist":
        persist((Identifiable<?>) arguments[0]);
        return null;
      // Entities stay managed for the whole run, so there is nothing to flush.
      case "flush":
      case "clear":
      case "close":
        return null;
      case "toString":
        return "BrowserTableStore";
      case "hashCode":
        return System.identityHashCode(proxy);
      case "equals":
        return proxy == arguments[0];
      default:
        break;
    }
    throw new UnsupportedOperationException("Unsupported entity store call: " + method);
  }

  private void persist(Identifiable<?> entity) {
    // Item renderers run on the client thread. A write from there would race.
    if (Thread.currentThread() != owner) throw new IllegalStateException(
      "Entity persisted outside the export thread: " + entity.getId()
    );
    if (table(entity.getClass()).putIfAbsent(entity.getId(), entity) != null) {
      throw new IllegalStateException(
        "Duplicate " + entity.getClass().getSimpleName() + ": " + entity.getId()
      );
    }
  }

  private Map<Object, Object> table(Class<?> type) {
    return entities.computeIfAbsent(type, ignored -> new LinkedHashMap<>());
  }

  /** A snapshot in insertion order; callers may persist while they iterate. */
  @SuppressWarnings("unchecked")
  <T> List<T> all(Class<T> type) {
    return new ArrayList<>((Collection<T>) table(type).values());
  }

  /** Entities in primary-key order, as HSQLDB's script writer emits them. */
  @SuppressWarnings({ "unchecked", "rawtypes" })
  private <T extends Identifiable<?>> List<T> sorted(Class<T> type) {
    List<T> rows = all(type);
    rows.sort((left, right) -> ((Comparable) left.getId()).compareTo(right.getId()));
    return rows;
  }

  /** Item groups exported with stack sizes also need their size-one group. */
  public static List<ItemGroup> itemGroups(EntityManager entityManager) {
    return of(entityManager).all(ItemGroup.class);
  }

  private static BrowserTableStore of(EntityManager entityManager) {
    return (BrowserTableStore) Proxy.getInvocationHandler(entityManager);
  }

  // ------------------------------------------------------------ writing

  /** Writes beside the target and renames, so a partial file never looks done. */
  void write(File target) throws IOException {
    Path path = target.toPath();
    Path temporary = path.resolveSibling(target.getName() + ".tmp");
    try (Script script = new Script(Files.newOutputStream(temporary))) {
      writeTables(script);
    }
    Files.move(temporary, path, StandardCopyOption.REPLACE_EXISTING);
  }

  private void writeTables(Script out) throws IOException {
    for (String definition : SCHEMA) out.line(definition);
    List<Aspect> aspects = sorted(Aspect.class);
    for (Aspect a : aspects)
      out.row("ASPECT", a.getId(), a.getDescription(), a.getName(), a.isPrimal(), id(a.getIcon()));
    Map<String, Object[]> links = new TreeMap<>();
    for (Aspect a : aspects)
      for (Aspect component : a.getComponents())
        links.put(a.getId() + '\0' + component.getId(), new Object[] {
          a.getId(),
          component.getId(),
        });
    out.rows("ASPECT_ASPECT", links.values());
    for (AspectEntry e : sorted(AspectEntry.class))
      out.row("ASPECT_ENTRY", e.getId(), e.getAmount(), id(e.getAspect()), id(e.getItem()));
    for (Fluid f : sorted(Fluid.class))
      out.row(
        "FLUID",
        f.getId(),
        f.getDensity(),
        f.getFluidId(),
        f.isGaseous(),
        f.getImageFilePath(),
        f.getInternalName(),
        f.getLocalizedName(),
        f.getLuminosity(),
        f.getModId(),
        f.getNbt(),
        f.getTemperature(),
        f.getUnlocalizedName(),
        f.getViscosity()
      );
    for (FluidBlock b : sorted(FluidBlock.class))
      out.row("FLUID_BLOCK", b.getId(), id(b.getBlock()), id(b.getFluid()));
    for (FluidContainer c : sorted(FluidContainer.class))
      out.row(
        "FLUID_CONTAINER",
        c.getId(),
        c.getFluidStack().getAmount(),
        id(c.getContainer()),
        id(c.getEmptyContainer()),
        id(c.getFluidStack().getFluid())
      );
    for (FluidGroup g : sorted(FluidGroup.class)) out.row("FLUID_GROUP", g.getId());
    for (FluidGroup g : all(FluidGroup.class)) {
      for (FluidStack s : g.getFluidStacks())
        out.row("FLUID_GROUP_FLUID_STACKS", g.getId(), s.getAmount(), id(s.getFluid()));
    }
    List<GregTechRecipe> gregTech = sorted(GregTechRecipe.class);
    for (GregTechRecipe r : gregTech)
      out.row(
        "GREG_TECH_RECIPE",
        r.getId(),
        r.getAdditionalInfo(),
        r.getAmperage(),
        r.getDuration(),
        r.getRecipeSpecialValue(),
        r.isRequiresCleanroom(),
        r.isRequiresLowGravity(),
        r.getVoltage(),
        r.getVoltageTier(),
        id(r.getRecipe())
      );
    for (GregTechRecipe r : all(GregTechRecipe.class)) {
      for (Item item : r.getSpecialItems()) out.row("GREG_TECH_RECIPE_ITEM", r.getId(), id(item));
      for (GregTechRecipeMetadata m : r.getMetadata())
        out.row("GREG_TECH_RECIPE_METADATA", r.getId(), m.getKey(), m.getValue());
    }
    for (GregTechRecipe r : gregTech) {
      int order = 0;
      for (String modOwner : r.getModOwners())
        out.row("GREG_TECH_RECIPE_MOD_OWNERS", r.getId(), modOwner, order++);
    }
    List<Item> items = sorted(Item.class);
    for (Item i : items)
      out.row(
        "ITEM",
        i.getId(),
        i.getImageFilePath(),
        i.getInternalName(),
        i.getItemDamage(),
        i.getItemId(),
        i.getLocalizedName(),
        i.getMaxDamage(),
        i.getMaxStackSize(),
        i.getModId(),
        i.getNbt(),
        i.getTooltip(),
        i.getUnlocalizedName()
      );
    for (Item i : items) {
      for (Map.Entry<String, Integer> tool : new TreeMap<>(i.getToolClasses()).entrySet())
        out.row("ITEM_TOOL_CLASSES", i.getId(), tool.getValue(), tool.getKey());
    }
    for (ItemGroup g : sorted(ItemGroup.class))
      out.row("ITEM_GROUP", g.getId(), id(g.getBaseItemGroup()));
    for (ItemGroup g : all(ItemGroup.class)) {
      for (ItemStack s : g.getItemStacks())
        out.row("ITEM_GROUP_ITEM_STACKS", g.getId(), id(s.getItem()), s.getStackSize());
    }
    for (Metadata m : all(Metadata.class)) {
      out.row("METADATA", m.getId(), m.getCreationTimeMillis(), m.getVersion());
      for (Plugin plugin : m.getActivePlugins())
        out.row("METADATA_ACTIVE_PLUGINS", m.getId(), plugin.name());
    }
    for (Mob m : sorted(Mob.class))
      out.row(
        "MOB",
        m.getId(),
        m.getArmour(),
        m.getHealth(),
        m.getHeight(),
        m.getImageFilePath(),
        m.isImmuneToFire(),
        m.getInternalName(),
        m.isLeashable(),
        m.getLocalizedName(),
        m.getModId(),
        m.getNbt(),
        m.getWidth()
      );
    for (MobInfo m : sorted(MobInfo.class))
      out.row(
        "MOB_INFO",
        m.getId(),
        m.isAllowedInPeaceful(),
        m.isAllowedInfernal(),
        m.isAlwaysInfernal(),
        m.isSoulVialUsable(),
        id(m.getMob())
      );
    for (MobInfo m : all(MobInfo.class)) {
      for (MobDrop d : m.getDrops())
        out.row(
          "MOB_INFO_DROPS",
          m.getId(),
          id(d.getItem()),
          d.isLootable(),
          d.isPlayerOnly(),
          d.getProbability(),
          d.getStackSize(),
          d.getTooltipNotes(),
          d.getType().name()
        );
      for (String spawn : m.getSpawnInfo()) out.row("MOB_INFO_SPAWN_INFO", m.getId(), spawn);
    }
    for (OreDictionary o : sorted(OreDictionary.class))
      out.row("ORE_DICTIONARY", o.getId(), o.getName(), id(o.getItemGroup()));
    writeQuests(out);
    writeRecipes(out);
  }

  private void writeQuests(Script out) throws IOException {
    List<Quest> quests = sorted(Quest.class);
    Map<String, Object[]> requirements = new TreeMap<>();
    for (Quest q : quests) {
      out.row(
        "QUEST",
        q.getId(),
        q.getDescription(),
        q.getName(),
        q.getQuestId(),
        q.getQuestLogic(),
        q.getRepeatTime(),
        q.getTaskLogic(),
        q.getVisibility(),
        id(q.getIcon())
      );
      for (Quest required : q.getRequiredQuests())
        requirements.put(q.getId() + '\0' + required.getId(), new Object[] {
          q.getId(),
          required.getId(),
        });
      int order = 0;
      for (Reward reward : q.getRewards()) out.row("QUEST_REWARD", q.getId(), id(reward), order++);
      order = 0;
      for (Task task : q.getTasks()) out.row("QUEST_TASK", q.getId(), id(task), order++);
    }
    out.rows("QUEST_QUEST", requirements.values());
    Map<String, Object[]> placed = new TreeMap<>();
    for (QuestLine l : sorted(QuestLine.class)) {
      out.row(
        "QUEST_LINE",
        l.getId(),
        l.getDescription(),
        l.getName(),
        l.getQuestLineId(),
        l.getVisibility(),
        id(l.getIcon())
      );
      for (Quest quest : l.getQuests())
        placed.put(l.getId() + '\0' + quest.getId(), new Object[] { l.getId(), quest.getId() });
    }
    out.rows("QUEST_LINE_QUEST", placed.values());
    for (QuestLine l : all(QuestLine.class)) {
      for (QuestLineEntry e : l.getQuestLineEntries())
        out.row(
          "QUEST_LINE_QUEST_LINE_ENTRIES",
          l.getId(),
          e.getPosX(),
          e.getPosY(),
          id(e.getQuest()),
          e.getSizeX(),
          e.getSizeY()
        );
    }
    for (Reward r : sorted(Reward.class)) {
      out.row(
        "REWARD",
        r.getId(),
        r.getCommand(),
        r.getCompleteQuestId(),
        r.isLevels(),
        r.getName(),
        r.getType().name(),
        r.getXp()
      );
      int order = 0;
      for (ItemGroup group : r.getItems())
        out.row("REWARD_ITEM_GROUP", r.getId(), id(group), order++);
    }
    for (Task t : sorted(Task.class)) {
      out.row(
        "TASK",
        t.getId(),
        t.isConsume(),
        t.getDimensionName(),
        t.getName(),
        t.getNumberRequired(),
        t.getType().name(),
        id(t.getMob().orElse(null))
      );
      int order = 0;
      for (ItemGroup group : t.getItems())
        out.row("TASK_ITEM_GROUP", t.getId(), id(group), order++);
      order = 0;
      for (FluidStack fluid : t.getFluids())
        out.row("TASK_FLUIDS", t.getId(), fluid.getAmount(), id(fluid.getFluid()), order++);
    }
  }

  private void writeRecipes(Script out) throws IOException {
    for (RecipeType t : sorted(RecipeType.class))
      out.row(
        "RECIPE_TYPE",
        t.getId(),
        t.getCategory(),
        t.getFluidInputDimension().getHeight(),
        t.getFluidInputDimension().getWidth(),
        t.getFluidOutputDimension().getHeight(),
        t.getFluidOutputDimension().getWidth(),
        t.getIconInfo(),
        t.getItemInputDimension().getHeight(),
        t.getItemInputDimension().getWidth(),
        t.getItemOutputDimension().getHeight(),
        t.getItemOutputDimension().getWidth(),
        t.isShapeless(),
        t.getType()
      );
    for (RecipeType t : all(RecipeType.class)) {
      for (Item icon : t.getIcon()) out.row("RECIPE_TYPE_ITEM", t.getId(), id(icon));
    }
    List<Recipe> recipes = sorted(Recipe.class);
    for (Recipe r : recipes) out.row("RECIPE", r.getId(), id(r.getRecipeType()));
    for (Recipe r : recipes) {
      for (Map.Entry<Integer, FluidGroup> e : new TreeMap<>(r.getFluidInputs()).entrySet())
        out.row("RECIPE_FLUID_GROUP", r.getId(), id(e.getValue()), e.getKey());
      for (Map.Entry<Integer, FluidStackWithProbability> e : new TreeMap<>(
        r.getFluidOutputs()
      ).entrySet())
        out.row(
          "RECIPE_FLUID_OUTPUTS",
          r.getId(),
          e.getValue().getAmount(),
          id(e.getValue().getFluid()),
          e.getValue().getProbability(),
          e.getKey()
        );
      for (Map.Entry<Integer, ItemGroup> e : new TreeMap<>(r.getItemInputs()).entrySet())
        out.row("RECIPE_ITEM_GROUP", r.getId(), id(e.getValue()), e.getKey());
      for (Map.Entry<Integer, ItemStackWithProbability> e : new TreeMap<>(
        r.getItemOutputs()
      ).entrySet())
        out.row(
          "RECIPE_ITEM_OUTPUTS",
          r.getId(),
          id(e.getValue().getItem()),
          e.getValue().getProbability(),
          e.getValue().getStackSize(),
          e.getKey()
        );
    }
  }

  private static Object id(Identifiable<?> entity) {
    return entity == null ? null : entity.getId();
  }

  /** Emits rows in HSQLDB's script syntax: ASCII, with other characters as \\uXXXX. */
  private static final class Script implements AutoCloseable {

    private static final byte[] HEX = "0123456789abcdef".getBytes(
      java.nio.charset.StandardCharsets.US_ASCII
    );
    private final OutputStream out;
    private final Map<String, Integer> widths = new LinkedHashMap<>();

    Script(OutputStream out) {
      this.out = new BufferedOutputStream(out, 1 << 20);
      for (String definition : SCHEMA) {
        String name = definition.substring("CREATE MEMORY TABLE PUBLIC.".length());
        int open = name.indexOf('(');
        int columns = 1;
        for (int i = open + 1, depth = 0; i < name.length() - 1; i++) {
          char character = name.charAt(i);
          if (character == '(') depth++;
          else if (character == ')') depth--;
          else if (character == ',' && depth == 0) columns++;
        }
        widths.put(name.substring(0, open), columns);
      }
    }

    void line(String text) throws IOException {
      ascii(text);
      out.write('\n');
    }

    void rows(String table, Collection<Object[]> rows) throws IOException {
      for (Object[] row : rows) row(table, row);
    }

    void row(String table, Object... values) throws IOException {
      ExportProgress.tick();
      Integer width = widths.get(table);
      if (width == null || width != values.length) throw new IllegalStateException(
        table + " expects " + width + " columns, got " + values.length
      );
      ascii("INSERT INTO ");
      ascii(table);
      ascii(" VALUES(");
      for (int i = 0; i < values.length; i++) {
        if (i > 0) out.write(',');
        value(values[i]);
      }
      ascii(")\n");
    }

    private void value(Object value) throws IOException {
      if (value == null) ascii("NULL");
      else if (value instanceof String) quoted((String) value);
      else if (value instanceof Boolean) ascii((Boolean) value ? "TRUE" : "FALSE");
      else if (value instanceof Double) {
        String text = value.toString();
        ascii(text);
        if (text.indexOf('E') < 0) ascii("E0");
      } else ascii(value.toString());
    }

    private void quoted(String text) throws IOException {
      out.write('\'');
      for (int i = 0; i < text.length(); i++) {
        char character = text.charAt(i);
        boolean literalEscape =
          character == '\\' && i + 1 < text.length() && text.charAt(i + 1) == 'u';
        if (character >= 0x20 && character <= 0x7f && !literalEscape) {
          out.write(character);
          if (character == '\'') out.write('\'');
        } else {
          ascii("\\u");
          for (int shift = 12; shift >= 0; shift -= 4) out.write(HEX[(character >> shift) & 0xf]);
        }
      }
      out.write('\'');
    }

    private void ascii(String text) throws IOException {
      for (int i = 0; i < text.length(); i++) out.write(text.charAt(i));
    }

    @Override
    public void close() throws IOException {
      out.close();
    }
  }

  // Column lists match the tables Hibernate generated from the same entities.
  private static final List<String> SCHEMA = Arrays.asList(
    "CREATE MEMORY TABLE PUBLIC.ASPECT(ID VARCHAR(255) NOT NULL PRIMARY KEY,DESCRIPTION V" +
      "ARCHAR(255) NOT NULL,NAME VARCHAR(255) NOT NULL,PRIMAL BOOLEAN NOT NULL,ICON_ID VARC" +
      "HAR(255))",
    "CREATE MEMORY TABLE PUBLIC.ASPECT_ASPECT(COMPONENT_OF_ID VARCHAR(255) NOT NULL,COMPO" +
      "NENTS_ID VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.ASPECT_ENTRY(ID VARCHAR(255) NOT NULL PRIMARY KEY,AMOUNT " +
      "INTEGER NOT NULL,ASPECT_ID VARCHAR(255),ITEM_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.FLUID(ID VARCHAR(255) NOT NULL PRIMARY KEY,DENSITY INTEGE" +
      "R NOT NULL,FLUID_ID INTEGER NOT NULL,GASEOUS BOOLEAN NOT NULL,IMAGE_FILE_PATH VARCHA" +
      "R(255) NOT NULL,INTERNAL_NAME VARCHAR(255) NOT NULL,LOCALIZED_NAME VARCHAR(255) NOT " +
      "NULL,LUMINOSITY INTEGER NOT NULL,MOD_ID VARCHAR(255) NOT NULL,NBT VARCHAR(32767) NOT" +
      " NULL,TEMPERATURE INTEGER NOT NULL,UNLOCALIZED_NAME VARCHAR(255) NOT NULL,VISCOSITY " +
      "INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.FLUID_BLOCK(ID VARCHAR(255) NOT NULL PRIMARY KEY,BLOCK_ID" +
      " VARCHAR(255),FLUID_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.FLUID_CONTAINER(ID VARCHAR(255) NOT NULL PRIMARY KEY,FLUI" +
      "D_STACK_AMOUNT INTEGER NOT NULL,CONTAINER_ID VARCHAR(255),EMPTY_CONTAINER_ID VARCHAR" +
      "(255),FLUID_STACK_FLUID_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.FLUID_GROUP(ID VARCHAR(255) NOT NULL PRIMARY KEY)",
    "CREATE MEMORY TABLE PUBLIC.FLUID_GROUP_FLUID_STACKS(FLUID_GROUP_ID VARCHAR(255) NOT " +
      "NULL,FLUID_STACKS_AMOUNT INTEGER NOT NULL,FLUID_STACKS_FLUID_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.GREG_TECH_RECIPE(ID VARCHAR(255) NOT NULL PRIMARY KEY,ADD" +
      "ITIONAL_INFO VARCHAR(32767) NOT NULL,AMPERAGE INTEGER NOT NULL,DURATION INTEGER NOT " +
      "NULL,RECIPE_SPECIAL_VALUE INTEGER NOT NULL,REQUIRES_CLEANROOM BOOLEAN NOT NULL,REQUI" +
      "RES_LOW_GRAVITY BOOLEAN NOT NULL,VOLTAGE INTEGER NOT NULL,VOLTAGE_TIER VARCHAR(255) " +
      "NOT NULL,RECIPE_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.GREG_TECH_RECIPE_ITEM(GREG_TECH_RECIPE_ID VARCHAR(255) NO" +
      "T NULL,SPECIAL_ITEMS_ID VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.GREG_TECH_RECIPE_METADATA(GREG_TECH_RECIPE_ID VARCHAR(255" +
      ") NOT NULL,METADATA_KEY VARCHAR(255) NOT NULL,METADATA_VALUE BIGINT NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.GREG_TECH_RECIPE_MOD_OWNERS(GREG_TECH_RECIPE_ID VARCHAR(2" +
      "55) NOT NULL,MOD_OWNERS VARCHAR(255),MOD_OWNERS_ORDER INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.ITEM(ID VARCHAR(255) NOT NULL PRIMARY KEY,IMAGE_FILE_PATH" +
      " VARCHAR(255) NOT NULL,INTERNAL_NAME VARCHAR(255) NOT NULL,ITEM_DAMAGE INTEGER NOT N" +
      "ULL,ITEM_ID INTEGER NOT NULL,LOCALIZED_NAME VARCHAR(255) NOT NULL,MAX_DAMAGE INTEGER" +
      " NOT NULL,MAX_STACK_SIZE INTEGER NOT NULL,MOD_ID VARCHAR(255) NOT NULL,NBT VARCHAR(3" +
      "2767) NOT NULL,TOOLTIP VARCHAR(32767) NOT NULL,UNLOCALIZED_NAME VARCHAR(255) NOT NUL" +
      "L)",
    "CREATE MEMORY TABLE PUBLIC.ITEM_TOOL_CLASSES(ITEM_ID VARCHAR(255) NOT NULL,TOOL_CLAS" +
      "SES INTEGER,TOOL_CLASSES_KEY VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.ITEM_GROUP(ID VARCHAR(255) NOT NULL PRIMARY KEY,BASE_ITEM" +
      "_GROUP_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.ITEM_GROUP_ITEM_STACKS(ITEM_GROUP_ID VARCHAR(255) NOT NUL" +
      "L,ITEM_STACKS_ITEM_ID VARCHAR(255),ITEM_STACKS_STACK_SIZE INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.METADATA(ID INTEGER NOT NULL PRIMARY KEY,CREATION_TIME_MI" +
      "LLIS BIGINT NOT NULL,VERSION VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.METADATA_ACTIVE_PLUGINS(METADATA_ID INTEGER NOT NULL,ACTI" +
      "VE_PLUGINS VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.MOB(ID VARCHAR(255) NOT NULL PRIMARY KEY,ARMOUR INTEGER N" +
      "OT NULL,HEALTH DOUBLE NOT NULL,HEIGHT DOUBLE NOT NULL,IMAGE_FILE_PATH VARCHAR(255) N" +
      "OT NULL,IMMUNE_TO_FIRE BOOLEAN NOT NULL,INTERNAL_NAME VARCHAR(255) NOT NULL,LEASHABL" +
      "E BOOLEAN NOT NULL,LOCALIZED_NAME VARCHAR(255) NOT NULL,MOD_ID VARCHAR(255) NOT NULL" +
      ",NBT VARCHAR(32767) NOT NULL,WIDTH DOUBLE NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.MOB_INFO(ID VARCHAR(255) NOT NULL PRIMARY KEY,ALLOWED_IN_" +
      "PEACEFUL BOOLEAN NOT NULL,ALLOWED_INFERNAL BOOLEAN NOT NULL,ALWAYS_INFERNAL BOOLEAN " +
      "NOT NULL,SOUL_VIAL_USABLE BOOLEAN NOT NULL,MOB_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.MOB_INFO_DROPS(MOB_INFO_ID VARCHAR(255) NOT NULL,DROPS_IT" +
      "EM_ID VARCHAR(255),DROPS_LOOTABLE BOOLEAN NOT NULL,DROPS_PLAYER_ONLY BOOLEAN NOT NUL" +
      "L,DROPS_PROBABILITY DOUBLE NOT NULL,DROPS_STACK_SIZE INTEGER NOT NULL,DROPS_TOOLTIP_" +
      "NOTES VARCHAR(16384),DROPS_TYPE VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.MOB_INFO_SPAWN_INFO(MOB_INFO_ID VARCHAR(255) NOT NULL,SPA" +
      "WN_INFO VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.ORE_DICTIONARY(ID VARCHAR(255) NOT NULL PRIMARY KEY,NAME " +
      "VARCHAR(255) NOT NULL,ITEM_GROUP_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.QUEST(ID VARCHAR(255) NOT NULL PRIMARY KEY,DESCRIPTION VA" +
      "RCHAR(32767) NOT NULL,NAME VARCHAR(255) NOT NULL,QUEST_ID VARCHAR(255) NOT NULL,QUES" +
      "T_LOGIC VARCHAR(255) NOT NULL,REPEAT_TIME INTEGER NOT NULL,TASK_LOGIC VARCHAR(255) N" +
      "OT NULL,VISIBILITY VARCHAR(255) NOT NULL,ICON_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.QUEST_QUEST(REQUIRED_BY_QUESTS_ID VARCHAR(255) NOT NULL,R" +
      "EQUIRED_QUESTS_ID VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.QUEST_REWARD(QUEST_ID VARCHAR(255) NOT NULL,REWARDS_ID VA" +
      "RCHAR(255) NOT NULL,REWARDS_ORDER INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.QUEST_TASK(QUEST_ID VARCHAR(255) NOT NULL,TASKS_ID VARCHA" +
      "R(255) NOT NULL,TASKS_ORDER INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.QUEST_LINE(ID VARCHAR(255) NOT NULL PRIMARY KEY,DESCRIPTI" +
      "ON VARCHAR(32767) NOT NULL,NAME VARCHAR(255) NOT NULL,QUEST_LINE_ID VARCHAR(255) NOT" +
      " NULL,VISIBILITY VARCHAR(255) NOT NULL,ICON_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.QUEST_LINE_QUEST(QUEST_LINES_ID VARCHAR(255) NOT NULL,QUE" +
      "STS_ID VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.QUEST_LINE_QUEST_LINE_ENTRIES(QUEST_LINE_ID VARCHAR(255) " +
      "NOT NULL,QUEST_LINE_ENTRIES_POSX INTEGER NOT NULL,QUEST_LINE_ENTRIES_POSY INTEGER NO" +
      "T NULL,QUEST_LINE_ENTRIES_QUEST_ID VARCHAR(255),QUEST_LINE_ENTRIES_SIZEX INTEGER NOT" +
      " NULL,QUEST_LINE_ENTRIES_SIZEY INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE(ID VARCHAR(255) NOT NULL PRIMARY KEY,RECIPE_TYPE_I" +
      "D VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_FLUID_GROUP(RECIPE_ID VARCHAR(255) NOT NULL,FLUID_" +
      "INPUTS_ID VARCHAR(255) NOT NULL,FLUID_INPUTS_KEY INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_FLUID_OUTPUTS(RECIPE_ID VARCHAR(255) NOT NULL,FLUI" +
      "D_OUTPUTS_VALUE_AMOUNT INTEGER NOT NULL,FLUID_OUTPUTS_VALUE_FLUID_ID VARCHAR(255),FL" +
      "UID_OUTPUTS_VALUE_PROBABILITY DOUBLE NOT NULL,FLUID_OUTPUTS_KEY INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_ITEM_GROUP(RECIPE_ID VARCHAR(255) NOT NULL,ITEM_IN" +
      "PUTS_ID VARCHAR(255) NOT NULL,ITEM_INPUTS_KEY INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_ITEM_OUTPUTS(RECIPE_ID VARCHAR(255) NOT NULL,ITEM_" +
      "OUTPUTS_VALUE_ITEM_ID VARCHAR(255),ITEM_OUTPUTS_VALUE_PROBABILITY DOUBLE NOT NULL,IT" +
      "EM_OUTPUTS_VALUE_STACK_SIZE INTEGER NOT NULL,ITEM_OUTPUTS_KEY INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_TYPE(ID VARCHAR(255) NOT NULL PRIMARY KEY,CATEGORY" +
      " VARCHAR(255) NOT NULL,FLUID_INPUT_DIMENSION_HEIGHT INTEGER NOT NULL,FLUID_INPUT_DIM" +
      "ENSION_WIDTH INTEGER NOT NULL,FLUID_OUTPUT_DIMENSION_HEIGHT INTEGER NOT NULL,FLUID_O" +
      "UTPUT_DIMENSION_WIDTH INTEGER NOT NULL,ICON_INFO VARCHAR(255) NOT NULL,ITEM_INPUT_DI" +
      "MENSION_HEIGHT INTEGER NOT NULL,ITEM_INPUT_DIMENSION_WIDTH INTEGER NOT NULL,ITEM_OUT" +
      "PUT_DIMENSION_HEIGHT INTEGER NOT NULL,ITEM_OUTPUT_DIMENSION_WIDTH INTEGER NOT NULL,S" +
      "HAPELESS BOOLEAN NOT NULL,TYPE VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.RECIPE_TYPE_ITEM(RECIPE_TYPE_ID VARCHAR(255) NOT NULL,ICO" +
      "N_ID VARCHAR(255) NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.REWARD(ID VARCHAR(255) NOT NULL PRIMARY KEY,COMMAND VARCH" +
      "AR(255) NOT NULL,COMPLETE_QUEST_ID VARCHAR(255) NOT NULL,LEVELS BOOLEAN NOT NULL,NAM" +
      "E VARCHAR(255) NOT NULL,TYPE VARCHAR(255) NOT NULL,XP INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.REWARD_ITEM_GROUP(REWARD_ID VARCHAR(255) NOT NULL,ITEMS_I" +
      "D VARCHAR(255) NOT NULL,ITEMS_ORDER INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.TASK(ID VARCHAR(255) NOT NULL PRIMARY KEY,CONSUME BOOLEAN" +
      " NOT NULL,DIMENSION_NAME VARCHAR(255) NOT NULL,NAME VARCHAR(255) NOT NULL,NUMBER_REQ" +
      "UIRED INTEGER NOT NULL,TYPE VARCHAR(255) NOT NULL,MOB_ID VARCHAR(255))",
    "CREATE MEMORY TABLE PUBLIC.TASK_FLUIDS(TASK_ID VARCHAR(255) NOT NULL,FLUIDS_AMOUNT I" +
      "NTEGER NOT NULL,FLUIDS_FLUID_ID VARCHAR(255),FLUIDS_ORDER INTEGER NOT NULL)",
    "CREATE MEMORY TABLE PUBLIC.TASK_ITEM_GROUP(TASK_ID VARCHAR(255) NOT NULL,ITEMS_ID VA" +
      "RCHAR(255) NOT NULL,ITEMS_ORDER INTEGER NOT NULL)"
  );
}
