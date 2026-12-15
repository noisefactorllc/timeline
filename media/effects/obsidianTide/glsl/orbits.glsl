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

vec2 spin(vec2 p, float a) {
    return vec2(cos(a)*p.x-sin(a)*p.y,sin(a)*p.x+cos(a)*p.y);
}

float streamPeriod(float k) {
    return 64.0*(0.29+0.08*sin(k*4.7));
}

float advance(float phase) {
    return 176.0*fract(3.0*phase/6.28318530718);
}

// The eddy preserves radius. Reverse its rotation to carry a point
// on a filament back into the world without integrating a velocity field.
vec2 twistPoint(vec2 p, float k, float period, float phase, float direction) {
    float offsetX = 9.3*k+2.0*sin(phase+1.8*k)+2.5*current;
    float offsetY = 4.2+1.9*sin(k*2.7+phase);
    vec2 eddy = vec2(period*(fract((p.x-offsetX)/period+0.5)-0.5),p.y-offsetY);
    float twist = 1.0-smoothstep(0.0,0.46*period,length(eddy));
    float turn = (2.8+2.1*current+1.1*sin(phase+2.0*k))*cos(3.14*k);
    return p+spin(eddy,direction*turn*twist*twist)-eddy;
}

float bandHeight(float u, float k, float phase) {
    return 4.1+1.8*sin(u)+0.76*sin(2.0*u+0.9*k+phase)+1.35*cos(2.9*k);
}

float branchOffset(float u, float phase) {
    return 0.19*sin(5.0*u+phase)+0.077*sin(11.0*u-phase);
}

float knotAt(float u, float k, float phase) {
    float beat = 0.5+0.5*cos(4.0*u-phase+1.41*sin(2.0*u+phase+k));
    return smoothstep(0.15,0.91,beat);
}

vec2 onFilament(float x, float k, float period, float phase, float branch, float across) {
    float u = 6.28318530718*(x-1.7*current)/period-phase+2.4*k;
    float y = bandHeight(u,k,phase)+branch*branchOffset(u,phase)+across;
    return twistPoint(vec2(x,y),k,period,phase,-1.0);
}

// Each spark keeps its strand and signed offset for its entire orbit.
// The head and successive pairs of wake points share a moving contour.
vec4 draw(vec2 pixel) {
    int row = int(pixel.y);
    int strand = row/4;
    int pairIndex = row-4*strand;
    int layer = strand/8;
    float k = float(max(0,2*layer-1));
    float braid = step(6.0,float(strand-8*layer));
    float branch = mix(-0.61,1.0,braid);
    vec2 id = vec2(floor(pixel.x),float(strand));
    float phase = 6.28318530718*fract(time);
    float period = streamPeriod(k);
    float pitch = period/176.0;
    float scatter = hashCell(id+vec2(23.0,37.0))+hashCell(id+vec2(13.0,79.0))+hashCell(id+vec2(97.0,31.0))-1.5;
    float across = mix(0.42,0.16,braid)*scatter;
    float jitter = hashCell(id+vec2(43.0,97.0));
    float x = pitch*(id.x+jitter+advance(phase));
    if (pairIndex == 0) {
        float u = 6.28318530718*(x-1.7*current)/period-phase+2.4*k;
        float knot = knotAt(u,k,phase);
        float density = spores*mix(0.0818*(0.21+0.79*knot),0.0608*(0.48+0.52*knot),braid)/pitch;
        float weight = smoothstep(0.0,0.12,density)*smoothstep(-0.10,0.10,density-hashCell(id));
        float path = branch*branchOffset(u,phase)+across;
        float tint = 0.19*k+0.23*sin(u)+0.13*cos(phase+k)+0.08*path;
        vec2 center = onFilament(x,k,period,phase,branch,across);
        return vec4(center,weight,tint);
    }
    float stepX = pitch*0.0065*trailIntensity;
    float endX = x-float(2*pairIndex)*stepX;
    vec2 a = onFilament(endX+stepX,k,period,phase,branch,across);
    vec2 b = onFilament(endX,k,period,phase,branch,across);
    return vec4(a,b);
}

void main() { fragColor = draw(gl_FragCoord.xy); }

/*
MIT License

Copyright (c) 2026 Noise Factor LLC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
