#version 300 es
// One face of a block, whose corners are in a table of all shapes.
precision highp float;
precision highp int;
precision highp usampler2D;
layout(location = 0) in uvec2 a_instance;
uniform mat4 u_matrix;
uniform usampler2D u_shapes;
out vec2 v_uv;
out vec4 v_color;
flat out float v_layer;
const int CORNERS[6] = int[6](QUAD_TRIANGLES);

// Two signed numbers of 16 bits are in one, in steps of 1/256.
float number(uint value) {
  return float(int(value << 16) >> 16) / 256.0;
}

void main() {
  uint shape = a_instance.y & ((1u << SHAPE_BITS) - 1u);
  int texel = int(shape) * 4 + CORNERS[gl_VertexID];
  uvec4 corner = texelFetch(u_shapes, ivec2(texel % TABLE_WIDTH, texel / TABLE_WIDTH), 0);
  uvec3 block = uvec3(a_instance.x, a_instance.x >> PLACE_BITS, a_instance.x >> (2 * PLACE_BITS));
  vec3 place = vec3(number(corner.x), number(corner.x >> 16), number(corner.y));
  gl_Position = u_matrix * vec4(vec3(block & ((1u << PLACE_BITS) - 1u)) + place, 1.0);
  v_uv = vec2(number(corner.y >> 16), number(corner.z));
  v_color = vec4((uvec4(corner.w) >> uvec4(0, 8, 16, 24)) & 255u) / 255.0;
  if ((a_instance.y & FADED) != 0u) v_color.a *= float(FADED_ALPHA);
  v_layer = float((a_instance.y & ~FADED) >> SHAPE_BITS);
}
