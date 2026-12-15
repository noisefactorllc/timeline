#version 300 es
// SPDX-FileCopyrightText: 2026 Noise Factor LLC
// SPDX-License-Identifier: MIT

precision highp float;
precision highp int;
uniform vec2 resolution;
uniform float time;
uniform float travel;
uniform float approach;
uniform float altitude;
uniform float bloom;
uniform float fracture;
uniform float fissure;
uniform float power;
uniform float current;
uniform float spores;
uniform float focus;
uniform float hue;
uniform float gloss;
uniform float halo;
uniform float trailIntensity;
uniform highp sampler2D sceneTex;
in vec2 v_texCoord;
out vec4 fragColor;

// Gather a compact HDR glow before the wider diffraction pass.
vec4 draw(vec2 uv) {
    ivec2 dims = ivec2(textureSize(sceneTex,0));
    vec2 grid = uv*vec2(dims);
    ivec2 center = ivec2(floor(grid+vec2(0.5)));
    vec3 sum = vec3(0.0);
    float weight = 0.0;
    for (int j = -3; j <= 2; j++) {
        for (int i = -3; i <= 2; i++) {
            ivec2 pos = clamp(center+ivec2(i,j),ivec2(0),dims-ivec2(1));
            vec3 c = texelFetch(sceneTex,pos,0).rgb;
            vec2 offset = vec2(center+ivec2(i,j))+vec2(0.5)-grid;
            float r2 = dot(offset,offset);
            float w = exp(-0.17*r2)*(1.0-smoothstep(5.0,16.0,r2));
            sum += w*max(vec3(0.0),c-vec3(0.16));
            weight += w;
        }
    }
    return vec4(sum/weight,1.0);
}

void main() { fragColor = draw(v_texCoord); }
