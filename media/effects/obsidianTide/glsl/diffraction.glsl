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
uniform highp sampler2D glowTex;
out vec4 fragColor;

// Integrate the long wings of the lens response in the reduced HDR buffer.
// The soft lobe collects diffuse spill. Only intense sources excite the spikes.
vec3 fetchLight(ivec2 coord, ivec2 hi) {
    return texelFetch(glowTex,clamp(coord,ivec2(0),hi),0).rgb;
}

vec3 spike(vec3 light) {
    float peak = max(light.g,max(light.b,light.r));
    float falloff = smoothstep(0.52,2.7,peak);
    return light*falloff;
}

vec4 draw(vec2 pixel) {
    ivec2 hi = ivec2(textureSize(glowTex,0))-ivec2(1);
    ivec2 center = ivec2(pixel);
    vec3 veil = vec3(0.0);
    vec3 streak = vec3(0.0);
    float total = 0.0;
    for (int j = -4; j <= 4; j++) {
        for (int i = -4; i <= 4; i++) {
            float radius2 = float(i*i+j*j);
            float w = 1.0/(1.0+0.18*radius2);
            ivec2 stepXY = ivec2(i,j);
            vec3 tap = fetchLight(center+stepXY,hi);
            veil += w*tap;
            total += w;
        }
    }
    for (int i = 1; i <= 12; i++) {
        float r = float(i);
        ivec2 x = ivec2(i,0);
        ivec2 a = ivec2(i,i);
        ivec2 b = ivec2(-i,i);
        vec3 tint = vec3(0.65,0.91,1.0)+0.24*cos(vec3(0.79,0.96,1.2)*r);
        vec3 axis = spike(fetchLight(center+x,hi))+spike(fetchLight(center-x,hi));
        axis += 0.52*(spike(fetchLight(center+a,hi))+spike(fetchLight(center-a,hi))
                     +spike(fetchLight(center+b,hi))+spike(fetchLight(center-b,hi)));
        streak += tint*axis/(1.0+0.29*r*r);
    }
    return vec4(0.48*veil/total+0.056*streak,1.0);
}

void main() { fragColor = draw(gl_FragCoord.xy); }
