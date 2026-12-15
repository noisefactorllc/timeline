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
out vec4 fragColor;

float hashCell(vec2 p) {
    uint h = (uint(int(p.x))*1597334677u) ^ (uint(int(p.y))*3812015801u);
    h = (h ^ (h >> 16u))*2246822519u;
    h = (h ^ (h >> 13u))*3266489917u;
    return float(h ^ (h >> 16u))*2.32830643654e-10;
}

vec3 camera(float phase) {
    return vec3(44.0*(travel-0.5),2.1+4.8*altitude,8.0*(approach-0.5));
}

// The two nearest nuclei define a bisector. Each plate has its own tilted
// mirror normal, with a bevel and a pulsing light source below the gap.
vec4 floorCell(vec2 p, float phase) {
    vec2 q = p*0.43;
    vec2 cell = floor(q);
    float first = 100.0;
    float second = 100.0;
    vec2 a = vec2(0.0);
    vec2 b = vec2(0.0);
    float id = 0.0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 key = cell+vec2(float(i),float(j));
            float seed = hashCell(key);
            vec2 d = key+vec2(0.5)+0.34*vec2(cos(seed*6.28+0.23*sin(phase)),sin(seed*6.28+0.23*sin(phase)))-q;
            float ds = dot(d,d);
            if (ds < first) { second = first; b = a; first = ds; a = d; id = seed; }
            else if (ds < second) { second = ds; b = d; }
        }
    }
    float edge = (second-first)/max(0.01,2.0*length(a-b));
    return vec4(normalize(b-a),edge,id);
}

float swell(vec2 p, float phase) {
    return 0.34*sin(0.61*p.x+0.31*p.y-2.0*phase)
        +0.23*sin(0.68*p.y+phase)+0.08*sin(1.09*p.x-0.44*p.y+3.0*phase);
}

// Snap the moving window to world texels. The surface remains stationary
// under camera translation, while its plates rise independently.
vec4 draw(vec2 pixel) {
    float phase = 6.28318530718*fract(time);
    vec2 origin = floor(camera(phase).xz*12.0)/12.0;
    vec2 p = origin+(pixel-vec2(256.0,0.0))/12.0;
    vec4 cell = floorCell(p,phase);
    float lift = 0.5+0.5*sin(phase*2.0+cell.w*19.0);
    float h = swell(p,phase)+0.29*min(cell.z*(0.36+1.8*lift),0.13+0.23*lift);
    float wave = 0.5+0.5*sin(0.82*p.x+0.41*p.y-3.0*phase+1.3*sin(p.y*0.45+phase));
    vec2 grid = abs(fract(p*vec2(0.92,1.25)+0.5)-0.5);
    float lattice = exp(-min(grid.x,grid.y)*16.0);
    float emission = (0.37*exp(-cell.z*13.0)+0.72*lattice)*(0.22+wave*wave);
    // Store a warped light column and its drift with the emitting fracture.
    float shear = 0.51*sin(2.18*p.x+1.17*p.y+phase)+0.23*sin(5.2*p.y-3.0*phase);
    float streak = 0.5+0.5*sin(13.6*p.x-6.3*p.y+shear*4.2+3.0*phase);
    float shaft = wave*(0.47*exp(-cell.z*4.7)+0.85*lattice)*streak*streak;
    return vec4(h,emission,shaft,shear);
}

void main() { fragColor = draw(gl_FragCoord.xy); }
