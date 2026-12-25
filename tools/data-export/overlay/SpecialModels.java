package com.github.dcysteine.nesql.exporter.main;

import com.github.dcysteine.nesql.exporter.render.IconMoment;
import com.gtnewhorizon.gtnhlib.client.renderer.CapturingTessellator;
import com.gtnewhorizon.gtnhlib.client.renderer.TessellatorManager;
import com.gtnewhorizon.gtnhlib.client.renderer.cel.model.quad.ModelQuadView;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import net.minecraft.client.model.ModelBox;
import net.minecraft.client.model.ModelRenderer;
import net.minecraft.client.renderer.Tessellator;
import net.minecraft.client.renderer.tileentity.TileEntityRendererDispatcher;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.util.Vec3;
import net.minecraftforge.client.ForgeHooksClient;
import net.minecraftforge.client.model.obj.Face;
import net.minecraftforge.client.model.obj.GroupObject;
import net.minecraftforge.client.model.obj.Vertex;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL20;

/**
 * Collects the models that a block's special renderer draws, instead of drawing them. ModelPartMixin
 * and ModelFileMixin hand them over with the settings that the renderer made for them.
 */
public final class SpecialModels {

  static final class Side {

    final int texture;
    /** x, y, z, u and v of four corners. The last two of a triangle are the same. */
    final float[][] corners;
    /** Red, green, blue and alpha from the lowest byte. */
    final int color;

    private Side(int texture, float[][] corners, int color) {
      this.texture = texture;
      this.corners = corners;
      this.color = color;
    }
  }

  /** The two lamps for blocks with a special renderer, as RenderHelper places them. */
  private static final Vec3[] LAMPS = {
    Vec3.createVectorHelper(0.2, 1, -0.7).normalize(),
    Vec3.createVectorHelper(-0.2, 1, 0.7).normalize(),
  };
  private static final float LAMP = 0.6f;
  private static final float AMBIENT = 0.4f;

  private static final FloatBuffer NUMBERS = BufferUtils.createFloatBuffer(16);
  /** Some models turn or float. */
  private static IconMoment moment;
  private static List<Side> sides;

  private SpecialModels() {}

  public static boolean recording() {
    return sides != null && BrowserMultiblockCapture.onClientThread();
  }

  /** What the block shows, relative to it. */
  static List<Side> of(TileEntity tile) {
    List<Side> result = new ArrayList<>();
    if (moment == null) moment = new IconMoment();
    moment.stop();
    CapturingTessellator capture = TessellatorManager.startCapturingAndGet();
    GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
    GL11.glMatrixMode(GL11.GL_MODELVIEW);
    GL11.glPushMatrix();
    int others;
    sides = result;
    try {
      // As WorldSceneRenderer.drawWorld does it.
      for (int pass = 0; pass < 2; pass++) {
        ForgeHooksClient.setRenderPass(pass);
        if (!tile.shouldRenderInPass(pass)) continue;
        GL11.glLoadIdentity();
        GL11.glEnable(GL11.GL_LIGHTING);
        GL11.glEnable(GL11.GL_CULL_FACE);
        GL11.glColor4f(1, 1, 1, 1);
        TileEntityRendererDispatcher.instance.renderTileEntityAt(tile, 0, 0, 0, 0);
      }
    } finally {
      sides = null;
      ForgeHooksClient.setRenderPass(-1);
      GL11.glMatrixMode(GL11.GL_MODELVIEW);
      GL11.glPopMatrix();
      GL11.glPopAttrib();
      others = TessellatorManager.stopCapturingToPooledQuads().size();
      capture.clearQuads();
      moment.leave();
    }
    if (others > 0) throw new IllegalStateException(
      "Its special renderer draws " + others + " sides without a model"
    );
    return result;
  }

  /** As ModelRenderer.render does it. */
  public static void part(ModelRenderer part, float scale) {
    if (part.isHidden || !part.showModel) return;
    GL11.glPushMatrix();
    GL11.glTranslatef(part.offsetX, part.offsetY, part.offsetZ);
    GL11.glTranslatef(
      part.rotationPointX * scale,
      part.rotationPointY * scale,
      part.rotationPointZ * scale
    );
    GL11.glRotatef((float) Math.toDegrees(part.rotateAngleZ), 0, 0, 1);
    GL11.glRotatef((float) Math.toDegrees(part.rotateAngleY), 0, 1, 0);
    GL11.glRotatef((float) Math.toDegrees(part.rotateAngleX), 1, 0, 0);
    Settings settings = new Settings();
    for (Object box : part.cubeList) box((ModelBox) box, scale, settings);
    if (part.childModels != null) for (Object child : part.childModels)
      ((ModelRenderer) child).render(scale);
    GL11.glPopMatrix();
  }

  private static void box(ModelBox box, float scale, Settings settings) {
    CapturingTessellator capture = TessellatorManager.startCapturingAndGet();
    try {
      Tessellator tessellator = TessellatorManager.get();
      box.render(tessellator, scale);
    } finally {
      for (Object captured : TessellatorManager.stopCapturingToPooledQuads()) {
        ModelQuadView quad = (ModelQuadView) captured;
        float[][] corners = new float[4][];
        for (int i = 0; i < 4; i++) corners[i] = settings.corner(
          quad.getX(i),
          quad.getY(i),
          quad.getZ(i),
          quad.getTexU(i),
          quad.getTexV(i)
        );
        settings.add(corners);
      }
      capture.clearQuads();
    }
  }

  /** The groups of a model file with one of the names, or all without. */
  public static void groups(List<GroupObject> groups, boolean named, String... names) {
    Settings settings = new Settings();
    for (GroupObject group : groups) {
      if (Arrays.stream(names).anyMatch(group.name::equalsIgnoreCase) != named) continue;
      for (Face face : group.faces) {
        float[][] corners = new float[4][];
        for (int i = 0; i < 4; i++) {
          int at = Math.min(i, face.vertices.length - 1);
          Vertex vertex = face.vertices[at];
          boolean textured = face.textureCoordinates != null && face.textureCoordinates.length > 0;
          corners[i] = settings.corner(
            vertex.x,
            vertex.y,
            vertex.z,
            textured ? face.textureCoordinates[at].u : 0,
            textured ? face.textureCoordinates[at].v : 0
          );
        }
        settings.add(corners);
      }
    }
  }

  /** What the renderer set for the next model. */
  private static final class Settings {

    private final float[] matrix = numbers(GL11.GL_MODELVIEW_MATRIX);
    private final float[] color = numbers(GL11.GL_CURRENT_COLOR);
    private final int texture = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
    /** Shaders of mods show the texture as it is. */
    private final boolean lit =
      GL11.glIsEnabled(GL11.GL_LIGHTING) && GL11.glGetInteger(GL20.GL_CURRENT_PROGRAM) == 0;
    private final boolean fromBehind = !GL11.glIsEnabled(GL11.GL_CULL_FACE);

    private static float[] numbers(int name) {
      NUMBERS.clear();
      GL11.glGetFloat(name, NUMBERS);
      float[] values = new float[16];
      for (int i = 0; i < 16; i++) values[i] = NUMBERS.get(i);
      return values;
    }

    float[] corner(float x, float y, float z, float u, float v) {
      float[] corner = { 0, 0, 0, u, v };
      for (int axis = 0; axis < 3; axis++) corner[axis] =
        matrix[axis] * x + matrix[4 + axis] * y + matrix[8 + axis] * z + matrix[12 + axis];
      return corner;
    }

    void add(float[][] corners) {
      int shade = shaded(corners);
      sides.add(new Side(texture, corners, shade));
      if (fromBehind) sides.add(
        new Side(texture, new float[][] { corners[0], corners[3], corners[2], corners[1] }, shade)
      );
    }

    private int shaded(float[][] corners) {
      float light = 1;
      if (lit) {
        light = AMBIENT;
        Vec3 normal = along(corners[0], corners[1])
          .crossProduct(along(corners[0], corners[2]))
          .normalize();
        for (Vec3 lamp : LAMPS) light += LAMP * (float) Math.max(0, normal.dotProduct(lamp));
      }
      int result = 0;
      for (int i = 0; i < 4; i++) {
        float value = Math.min(1, i == 3 ? color[i] : color[i] * light);
        result |= Math.round(value * 255) << (i * 8);
      }
      return result;
    }

    private static Vec3 along(float[] from, float[] to) {
      return Vec3.createVectorHelper(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    }
  }
}
