#version 300 es
precision highp float;
precision highp sampler2DArray;
#if MOST_TEXTURES != 4
#error "Read as many textures below"
#endif
uniform sampler2DArray u_textures[MOST_TEXTURES];
in vec2 v_uv;
in vec4 v_color;
flat in float v_layer;
out vec4 color;

void main() {
  vec2 across = dFdx(v_uv);
  vec2 down = dFdy(v_uv);
  int group = int(v_layer) / LAYERS;
  vec3 place = vec3(v_uv, v_layer - float(group * LAYERS));
  vec4 texel = vec4(1.0);
  // A shader can only choose a texture by a fixed number.
  if (v_layer >= 0.0) {
    if (group == 0) texel = textureGrad(u_textures[0], place, across, down);
    else if (group == 1) texel = textureGrad(u_textures[1], place, across, down);
    else if (group == 2) texel = textureGrad(u_textures[2], place, across, down);
    else if (group == 3) texel = textureGrad(u_textures[3], place, across, down);
  }
  texel *= v_color;
  if (texel.a < 0.1) discard;
  color = vec4(texel.rgb * texel.a, texel.a);
}
