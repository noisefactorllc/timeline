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
// Crystal growth is evaluated once per facet family, independent of the camera.
vec3 rotX(vec3 p,float q) { p.yz=spin(p.yz,q); return p; }
vec3 rotY(vec3 p,float q) { p.zx=spin(p.zx,q); return p; }
vec3 rotZ(vec3 p,float q) { p.xy=spin(p.xy,q); return p; }
const float tau=6.283185307;
vec4 draw(vec2 pixel) {
    int col=int(pixel.x);
    int row=int(pixel.y);
    int branch=row/8;
    int id=row-branch*8;
    float i=floor(float(branch)/12.0);
    float j=mod(float(branch),12.0);
    float s=hashCell(vec2(i,j));
    float q=j/11.0;
    float t=tau*fract(time)*(form>5.5?2.0:1.0);
    float a=tau*i/12.0;
    float b=tau*j/12.0;
    float reach=1.0+0.20*strike+0.13*signal;
    float pulse=sin(t*2.0-3.0*q+4.0*a);
    float twist=t+a+q*3.0;
    vec3 root=vec3(0.0), d=vec3(0.0,1.0,0.0);
    float h=1.0, aspect=0.26;
    if (form<0.5 || form>5.5) {
        // Two nested whorls. Their tips bend behind the central seed.
        float tier=mod(i,2.0);
        float r=0.32+q*(3.0+1.9*openPetals+strike*0.5)+tier*0.34;
        float az=a+t+q*(1.36+0.6*sin(t*2.0))+0.12*pulse;
        float z=0.8*cos(2.0*a+t+3.7*q)+1.9*q*q-0.6+1.35*tier;
        root=rotZ(vec3(r,0.0,z),az);
        d=rotZ(vec3(0.98,0.8*sin(q*4.3+t)+0.44,1.3*sin(q*3.0-1.2+openPetals*1.4)+0.58*pulse),az);
        h=(0.69+0.39*sin(3.14159*q)+0.35*s)*(1.12-tier*0.28)*reach;
        aspect=0.36-0.12*q;
    } else if (form<1.5) {
        // Counter-rotating, inclined armillary hoops orbit a suspended seed.
        float layer=floor(i/3.0);
        float arm=mod(i,3.0);
        float turn=(mod(layer,2.0)*2.0-1.0)*t;
        float v=b/3.0+arm*tau/3.0+turn;
        float r=1.0+layer*1.41+0.23*pulse+0.44*strike;
        float tilt=0.38+layer*0.79+0.34*sin(2.0*t+layer);
        float spinAxis=layer*1.765+turn;
        root=rotZ(rotX(rotZ(vec3(r,0.0,0.4*sin(v*3.0)),v),tilt),spinAxis);
        d=rotZ(rotX(rotZ(vec3(0.5+0.9*sin(v*6.0+t),1.1,0.85*cos(v*6.0+t)),v),tilt),spinAxis);
        h=(0.39+0.21*layer)*(0.58+0.68*s+0.28*pulse)*reach;
        aspect=0.31;
    } else if(form<2.5) {
        // A train of twelve-bladed irises. The flight repeats on a whole pitch.
        float lid=mod(i-4.0*fract(time)+1.0,12.0)-1.0;
        float z=lid*3.65;
        float k=mod(i,4.0);
        float sense=1.0-2.0*mod(i,2.0);
        float az=b+t*sense+k*0.36;
        float r=4.22+0.63*sin(t*2.0+k*1.571)+0.61*cos(az*3.0+2.0*t)-0.39*strike;
        root=rotZ(vec3(r,0.0,0.71*cos(az*3.0-t)),az)+vec3(0.7*sin(z*0.4+t),0.55*cos(z*0.27+t),z);
        d=rotZ(vec3(-1.0,0.87*sense+0.43*cos(t+k),0.74+0.55*sin(az*3.0)),az);
        h=reach*(1.17+0.45*cos(az*3.0+k+t)+0.16*openPetals);
        aspect=0.29;
        pulse=sin(t*2.0-3.0*q+k*1.570796); s=hashCell(vec2(k,j)); twist=t*sense+j*1.2;
    } else if(form<3.5) {
        // Interlaced double helices with each vane banked along the helix.
        float ribbon=floor(i/3.0);
        float l=(mod(i,3.0)*12.0+j)/36.0;
        float az=tau*(l*1.6+ribbon*0.25)+t;
        float r=2.0+1.1*sin(l*tau-t)+0.39*strike;
        root=rotX(vec3(0.0,r,0.0),az)+vec3(18.0*(l-0.5),0.55*sin(l*tau+t),0.0);
        d=rotX(vec3(0.74,0.42+0.55*sin(az*2.0),0.81),az);
        h=reach*(0.47+0.34*cos(t*2.0-l*18.85)+0.31*s);
        aspect=0.31;
    } else if(form<4.5) {
        // A constellation of spinning satellite blooms.
        float axis=i<6.0?1.0:-1.0;
        float az=mod(i,6.0)*tau/6.0+t+axis*0.27;
        float rad=(3.65+0.8*sin(2.0*t+3.0*az)+0.85*strike);
        vec3 hub=rotZ(vec3(rad,0.0,axis*2.32+1.1*sin(t+az*2.0)),az);
        float u=(j+0.5)/6.0-1.0;
        vec3 face=rotZ(vec3(sqrt(1.0-u*u),0.0,u),j*2.39996+t*axis*2.0);
        d=rotY(face,t+az);
        root=hub+0.78*d;
        h=(0.56+0.58*s)*reach;
        aspect=0.26;
    } else {
        // Radial combs rise in waves, then twist into a mirrored turbine.
        float turn=a-t;
        float height=0.5+0.5*cos(3.0*t-1.05*j+3.0*a);
        float r=1.15+0.48*j;
        float angle=turn+0.56*cos(q*2.85+t);
        root=rotZ(vec3(r,0.0,2.85*sin(2.0*a+q*4.3+t)),angle);
        d=rotZ(vec3(0.19+0.61*height,0.41+openPetals,0.98*sin(1.8*q+t*2.0)),angle);
        h=(0.42+1.34*height+0.33*s)*reach;
        aspect=0.25;
    }
    d=normalize(d);
    vec3 across=normalize(cross(d,abs(d.z)>0.95?vec3(0.,1.,0.):vec3(0.,0.,1.)));
    vec3 side=cross(across,d);
    float v=float(id);
    float seed=hashCell(vec2(floor(s*847.0),v));
    // Each spine carries two paired lancets and detached chips further out.
    if(id==0) return packBlade(col,root+d*h*0.29,d*h,aspect*h,twist+s*5.0,s);
    float az=v*2.39996+twist*2.0;
    vec3 lateral=cos(az)*across+sin(az)*side;
    float freeChip=step(4.5,v);
    float push=0.36+0.43*openPetals+0.28*pulse+0.31*strike;
    float scale=h*mix(0.29+0.29*seed,0.065+0.19*seed,freeChip);
    vec3 arm=normalize(d*(0.54+seed)+lateral*push);
    vec3 pos=root+h*((0.14+0.14*v)*d+lateral*push*(0.38+freeChip*(0.59+0.7*seed)));
    pos+=arm*scale*0.23;
    return packBlade(col,pos,arm*scale,scale*(0.18+0.22*seed),twist+v+seed*3.6,seed);
}
void main(){fragColor=draw(gl_FragCoord.xy);}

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
