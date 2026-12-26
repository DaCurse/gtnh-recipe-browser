#version 300 es
// One whole side of a block: a mark, or a hatch position in the color of its hint dot.
precision highp float;
precision highp int;
layout(location = 0) in uvec2 a_instance;
uniform mat4 u_matrix;
uniform vec3 u_colors[DOT_COLORS];
uniform float u_layer;
out vec2 v_uv;
out vec4 v_color;
flat out float v_layer;
const int CORNERS[6] = int[6](QUAD_TRIANGLES);
const vec2 SQUARE[4] = vec2[4](vec2(0, 0), vec2(1, 0), vec2(1, 1), vec2(0, 1));

void main() {
  uint side = a_instance.y & 7u;
  vec2 corner = SQUARE[CORNERS[gl_VertexID]];
  vec3 place =
    side == 0u ? vec3(corner.x, 0.0, corner.y) :
    side == 1u ? vec3(corner.x, 1.0, 1.0 - corner.y) :
    side == 2u ? vec3(1.0 - corner.x, corner.y, 0.0) :
    side == 3u ? vec3(corner.x, corner.y, 1.0) :
    side == 4u ? vec3(0.0, corner.y, corner.x) :
    vec3(1.0, corner.y, 1.0 - corner.x);
  uvec3 block = uvec3(a_instance.x, a_instance.x >> PLACE_BITS, a_instance.x >> (2 * PLACE_BITS));
  gl_Position = u_matrix * vec4(vec3(block & ((1u << PLACE_BITS) - 1u)) + place, 1.0);
  v_uv = vec2(corner.x, 1.0 - corner.y);
  v_layer = u_layer;
  v_color = u_layer < 0.0
    ? vec4(u_colors[(a_instance.y >> 3) % uint(DOT_COLORS)], HATCH_ALPHA)
    : vec4(1.0);
}
