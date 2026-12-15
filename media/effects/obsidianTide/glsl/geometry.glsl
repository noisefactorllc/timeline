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

// Each row describes one crystal. Columns hold its bounding sphere and the
// inverse basis of its asymmetric octahedron, shared by all viewing rays.
vec4 packBlade(int col, vec3 center, vec3 axis, float radius, float twist, float seed) {
    float h = length(axis);
    vec3 v = axis/h;
    vec3 side = normalize(cross(v,vec3(0.003,0.001,1.0)));
    vec3 u = side*cos(twist)+cross(v,side)*sin(twist);
    vec3 w = cross(u,v);
    float shear = 0.39*sin(13.0*seed);
    if (col == 0) { return vec4(center,h*h+radius*radius); }
    if (col == 1) { return vec4(u/radius+v*(shear/h),seed); }
    if (col == 2) { return vec4(v/h,h); }
    return vec4(w*(1.41/radius),radius);
}

vec4 draw(vec2 pixel) {
    int col = int(pixel.x);
    int rowId = int(pixel.y);
    float phase = 6.28318530718*fract(time);
    if (rowId < 1200) {
        int i = rowId/240;
        int j = (rowId-i*240)/8;
        int part = rowId-i*240-j*8;
        float k = float(i)-2.0;
        vec3 hub = vec3(k*20.0,7.1+0.66*sin(phase+k),21.0+3.1*cos(k*4.1));

        float turn = phase+k*1.7;
        float tilt = 0.44*sin(phase+2.0*k);

        float f = float(j);
        float seed = hashCell(vec2(f,k+17.0));
        float a = f*2.399963+turn;
        float pulse = 0.5+0.5*sin(2.0*phase+f*0.39+k);
        float spread = fracture*(0.55+0.45*pulse);
        float size = 1.0;
        vec3 dir = vec3(cos(a),0.0,sin(a));
        vec3 pos = vec3(0.0);
        if (i == 2) {
            // A pair of unfurling spiral arms.
            float arm = floor(f/15.0);
            float q = (f-arm*15.0)/14.0;
            a = 3.14159265*arm+turn+q*(3.9+1.2*bloom);
            float r = 0.63+q*q*(4.3+1.6*spread);
            vec2 xy = spin(vec2(r,0.0),a);
            vec2 dv = spin(vec2(0.24+bloom,1.0),a);
            pos = vec3(xy,1.5*sin(2.0*a+phase)+seed*spread);
            dir = normalize(vec3(dv,0.63*cos(2.0*a+phase)));
            size = 0.46+1.67*q;
        } else if (i == 1 || i == 4) {
            // A chalice of blades opens in successive whorls.
            float q = f/29.0;
            float opening = 0.16+q*(0.92+0.78*bloom);
            dir = dir*sin(opening)+vec3(0.0,cos(opening),0.0);
            pos = dir*(2.1+1.6*spread+seed)-vec3(0.0,1.7,0.0);
            size = 1.35+0.74*seed;
        } else {
            // Dislocated vertebrae wind around a vertical spine.
            float q = f/29.0;
            a = f*0.51+turn*2.0;
            dir = normalize(vec3(cos(a),0.43+0.78*sin(a+phase),sin(a)));
            size = 0.53+1.24*sin(3.14159265*q);
            pos = vec3(cos(a),0.0,sin(a))*size*(0.86+spread)+vec3(1.4*sin(q*5.0+phase),10.0*q-5.0,0.0);
        }
        vec2 pp = spin(pos.xy,tilt);
        vec2 dd = spin(dir.xy,tilt);
        vec3 center = hub+vec3(pp,pos.z);
        vec3 axis = vec3(dd,dir.z)*size*(0.88+0.44*seed);

        if (part == 0) { return packBlade(col,center,axis,size*(0.36+0.25*seed),a+phase,seed); }
        vec3 lateral = normalize(cross(dir,vec3(0.12,1.0,0.31)));
        if (part >= 4) {
            // A second generation curls away from the long axis. As the
            // parent opens, the tips detach and rotate on their own axes.
            float t = float(part-4)/3.0;
            float curl = a+phase+4.1*t;
            vec3 tangent = normalize(cross(normalize(axis),lateral)+vec3(0.001));
            vec3 radial = cos(curl)*lateral+sin(curl)*tangent;
            float reach = 0.38+spread*0.89;
            vec3 tip = center+axis*(0.72+t*0.91)+size*reach*radial*(0.52+0.64*t);
            float scale = size*(0.31-0.18*t);
            return packBlade(col,tip,normalize(radial+0.68*dir)*scale,scale*0.33,curl,seed+t);
        }
        float g = float(part-1);
        float side = cos(g*3.14159265);
        vec3 drift = lateral*side+vec3(0.0,0.38*sin(a+g+phase),0.0);
        vec3 bud = center+axis*(0.43+0.32*g)+size*drift*(0.29+spread*(0.47+0.19*g));
        return packBlade(col,bud,(axis+size*drift*0.62)*(0.46-0.15*g),size*(0.135-0.045*g),turn+g,seed+g*0.13);
    }
    int i = (rowId-1200)/13;
    int j = rowId-1200-i*13;
    float k = float(i);
    float row = floor(k/8.0);
    float seed = hashCell(vec2(k,11.0));
    float h = (1.0+2.3*seed)*(1.0+row*0.72);
    vec3 root = vec3((k-row*8.0-3.5)*11.0+4.1*row,0.0,10.0+15.0*row+5.2*sin(k*4.7));
    float f = float(j);
    float id = hashCell(vec2(k,f));
    float a = f*2.4+0.34*sin(phase+k);
    float s = (0.24+0.81*id)*h;
    if (seed < 0.42) {
        // Fronds grow in opposing pairs up a flexing stem.
        float t = f/12.0;
        float bend = 0.38*sin(phase+k+2.3*t);
        vec3 base = root+h*vec3(bend*t,1.75*t,0.13*sin(3.0*t+k));
        vec3 axis = h*(0.46-0.25*t)*vec3(cos(f*3.14159265),0.72+0.32*sin(phase+f),0.36*sin(a));
        return packBlade(col,base+0.79*axis,axis,h*(0.085-0.054*t),a,id);
    }
    float bend = 0.18+0.84*f/13.0+0.17*sin(phase*2.0+f);
    vec3 axis = s*vec3(bend*cos(a),1.0-0.46*bend,bend*sin(a));
    vec3 center = root+0.76*axis;

    return packBlade(col,center,axis,0.24*s,a+0.21*sin(phase),id);
}

void main() { fragColor = draw(gl_FragCoord.xy); }
