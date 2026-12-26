#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform bool u_textured;
uniform bool u_blended;
// 1 for less, 2 for equal and 4 for greater, added up.
uniform int u_test;
uniform float u_limit;
// The factor of light that is added to what is behind it, or 0.
uniform int u_adds;
centroid in vec2 v_place;
in vec4 v_color;
out vec4 color;

void main() {
  color = v_color;
  if (u_textured) color *= texture(u_texture, v_place);
  float alpha = floor(color.a * 255.0 + 0.5);
  float limit = floor(u_limit * 255.0 + 0.5);
  bool passes =
    (u_test & 1) != 0 && alpha < limit ||
    (u_test & 2) != 0 && alpha == limit ||
    (u_test & 4) != 0 && alpha > limit;
  if (!passes) discard;
  if (!u_blended) color.a = 1.0;
  if (u_adds != 0) {
    if (u_adds == SRC_ALPHA) color.rgb *= color.a;
    if (u_adds == SRC_COLOR) color.rgb *= color.rgb;
    color.a = max(color.r, max(color.g, color.b));
  }
}
