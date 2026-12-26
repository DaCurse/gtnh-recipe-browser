#version 300 es
layout(location = 0) in vec3 a_place;
layout(location = 1) in vec2 a_texel;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec3 a_normal;
uniform mat4 u_matrix;
uniform vec2 u_size;
uniform bool u_lit;
uniform vec3 u_first;
uniform vec3 u_second;
// Smooth edges must not read beyond the edge of the texture.
centroid out vec2 v_place;
out vec4 v_color;

void main() {
  gl_Position = u_matrix * vec4(a_place, 1.0);
  v_place = a_texel / u_size;
  float shine = max(dot(a_normal, u_first), 0.0) + max(dot(a_normal, u_second), 0.0);
  float light = float(AMBIENT) + float(DIFFUSE) * shine;
  v_color = u_lit ? vec4(min(a_color.rgb * light, 1.0), a_color.a) : a_color;
}
