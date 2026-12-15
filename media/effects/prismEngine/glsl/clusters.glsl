#version 300 es
// SPDX-FileCopyrightText: 2026 Noise Factor LLC
// SPDX-License-Identifier: MIT

precision highp float;
precision highp int;
uniform vec2 resolution;
uniform float time;
uniform float form;
uniform float distanceCam;
uniform float orbit;
uniform float angle;
uniform float tilt;
uniform float roll;
uniform float strike;
uniform float snare;
uniform float signal;
uniform float hue;
uniform float openPetals;
uniform float halo;
uniform highp sampler2D shapeTex;
out vec4 fragColor;

// Tight world bounds follow the moving children. Both primary rays and
// reflections can skip an entire branch without losing detached fragments.
vec4 draw(vec2 pixel) {
    int row = int(pixel.y);
    vec3 lo = vec3(1000.0);
    vec3 hi = vec3(-1000.0);
    // Tighten the parent bounds with the same orientation as each leaf.
    int first = row*8;
    int count = 8;
    if (row >= 144) {first=(row-144)*32; count=32;}
    if (row >= 180) {first=(row-180)*96; count=96;}
    for (int j = 0; j < count; j++) {
        int i = first+j;
        vec3 center = texelFetch(shapeTex,ivec2(0,i),0).xyz;
        vec4 U = texelFetch(shapeTex,ivec2(1,i),0);
        vec4 V = texelFetch(shapeTex,ivec2(2,i),0);
        vec4 W = texelFetch(shapeTex,ivec2(3,i),0);
        float shear = 0.39*sin(13.0*U.w);
        vec3 side = (U.xyz-shear*V.xyz)*W.w;
        vec3 tip = V.xyz*V.w*V.w-side*(shear*W.w);
        vec3 extent = max(abs(tip),max(abs(side*W.w),abs(W.xyz)*(W.w*W.w/1.9881)))+vec3(0.002);
        lo = min(lo,center-extent);
        hi = max(hi,center+extent);
    }
    if (pixel.x < 1.0) { return vec4(lo,0.0); }
    return vec4(hi,0.0);
}

void main() { fragColor = draw(gl_FragCoord.xy); }
