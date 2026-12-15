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
uniform highp sampler2D reefTex;
uniform highp sampler2D orbitTex;
in vec2 v_texCoord;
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

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f*f*(vec2(3.0)-2.0*f);
    return mix(mix(hashCell(i),hashCell(i+vec2(1.0,0.0)),f.x),
               mix(hashCell(i+vec2(0.0,1.0)),hashCell(i+vec2(1.0)),f.x),f.y);
}

vec3 spectrum(float t) {
    float h = fract(t+hue-0.5);
    vec3 sea = vec3(0.003,0.92,0.71);
    vec3 c = mix(sea,vec3(0.024,0.04,1.0),smoothstep(0.0,0.23,h));
    c = mix(c,vec3(0.61,0.012,1.0),smoothstep(0.23,0.48,h));
    c = mix(c,vec3(1.0,0.078,0.05),smoothstep(0.48,0.70,h));
    c = mix(c,vec3(0.014,0.09,0.72),smoothstep(0.70,0.83,h));
    return mix(c,sea,smoothstep(0.83,1.0,h));
}

vec3 camera(float phase) {
    return vec3(44.0*(travel-0.5),2.1+4.8*altitude,8.0*(approach-0.5));
}

vec3 sight(vec2 uv, float phase) {
    uv = spin(uv,0.072*sin(phase+0.32)+0.024*sin(phase*2.0));
    return normalize(vec3(uv.x+0.105*sin(phase),uv.y+0.062-0.11*altitude,1.08));
}

float streamPeriod(float k) {
    return 64.0*(0.29+0.08*sin(k*4.7));
}

float advance(float phase) {
    return 176.0*fract(3.0*phase/6.28318530718);
}

// Undo the filament rotation. The radius times the angular derivative
// bounds the extra search width caused by shear around a tight bend.
vec3 bandSpace(vec2 p, float k, float period, float phase) {
    float offsetX = 9.3*k+2.0*sin(phase+1.8*k)+2.5*current;
    float offsetY = 4.2+1.9*sin(k*2.7+phase);
    vec2 eddy = vec2(period*(fract((p.x-offsetX)/period+0.5)-0.5),p.y-offsetY);
    float r = min(1.0,length(eddy)/(0.46*period));
    float twist = 1.0-smoothstep(0.0,1.0,r);
    float turn = (2.8+2.1*current+1.1*sin(phase+2.0*k))*cos(3.14*k);
    float shear = 12.0*r*r*(1.0-r)*twist;
    float stretch = 1.0+abs(turn)*(shear+0.05);
    return vec3(p+spin(eddy,turn*twist*twist)-eddy,stretch);
}

float bandHeight(float u, float k, float phase) {
    return 4.1+1.8*sin(u)+0.76*sin(2.0*u+0.9*k+phase)+1.35*cos(2.9*k);
}

// Follow the wake backwards along the same strand, then measure
// the closest segment in the world plane before depth compositing.
vec3 worldTrail(vec2 p, int i, float k, float pitch, float phase, float blur, float aa) {
    float period = streamPeriod(k);
    vec3 band = bandSpace(p,k,period,phase);
    vec2 q = band.xy;
    float u = 6.28318530718*(q.x-1.7*current)/period-phase+2.4*k;
    if (abs(q.y-bandHeight(u,k,phase)) > 1.38) { return vec3(0.0); }
    float strength = trailIntensity*0.01;
    vec3 light = vec3(0.0);
    float reach = 0.15+max(0.33,2.0*aa)*band.z;
    float grid = q.x/pitch-advance(phase);
    int first = int(floor(grid-reach));
    int last = int(floor(grid+reach+3.9*strength));
    for (int column = first; column <= last; column++) {
        int tile = int(floor(float(column)/176.0));
        int slot = column-176*tile;
        vec2 point = p-vec2(float(tile)*period,0.0);
        for (int lane = 0; lane < 8; lane++) {
            int strand = i*8+lane;
            ivec2 addr = ivec2(slot,strand*4);
            vec4 head = texelFetch(orbitTex,addr,0);
            float visibility = head.z;
            if (visibility < 0.001) { continue; }
            vec2 d0 = (head.xy-point)/pitch;
            float best = 0.018+4.0*aa*aa;
            float life = 1.0;
            for (int j = 0; j < 3; j++) {
                vec4 pair = texelFetch(orbitTex,addr+ivec2(0,j+1),0);
                for (int m = 0; m < 2; m++) {
                    vec2 d1 = (mix(pair.xy,pair.zw,float(m))-point)/pitch;
                    vec2 segment = d1-d0;
                    float f = clamp(-dot(d0,segment)/max(0.0000001,dot(segment,segment)),0.0,1.0);
                    vec2 delta = d0+f*segment;
                    float rr = dot(delta,delta);
                    if (rr < best) {
                        best = rr;
                        life = (float(2*j+m)+f)/6.0;
                    }
                    d0 = d1;
                }
            }
            if (life >= 1.0) { continue; }
            vec2 id = vec2(float(slot),float(strand));
            float b = hashCell(id+vec2(61.0,11.0));
            float fade = 1.0-life;
            float c = hashCell(id+vec2(19.0,83.0));
            float size = 0.023+0.028*c+0.050*pow(c,9.0);
            float width2 = (0.24*size*size+0.29*blur*blur)*(0.24+0.76*fade)+aa*aa;
            float line = exp(-1.4*best/width2);
            // A line spreads its light across one dimension as its footprint widens.
            float energy = sqrt(0.24*size*size*(0.24+0.76*fade)/width2);
            vec3 pigment = spectrum(head.w+0.18*(b-0.5));
            light = max(light,pigment*(3.36*strength*visibility*energy*line*fade*fade));
        }
    }
    return light;
}

// Trace the luminous paths separately. The reef depth clips each layer
// in the current view. Store that depth for edge-aware reconstruction.
vec4 draw(vec2 uv) {
    float phase = 6.28318530718*fract(time);
    float aspect = resolution.x/resolution.y;
    float framing = max(1.0,1.28/aspect);
    float px = framing*abs(dFdy(uv.y));
    vec3 eye = camera(phase);
    vec3 ray = sight((uv-0.5)*vec2(aspect,1.0)*framing,phase);
    float dist = texelFetch(reefTex,ivec2(uv*vec2(textureSize(reefTex,0))),0).a;
    vec3 light = vec3(0.0);
    float focal = 0.72+23.0*focus*focus;
    if (trailIntensity <= 0.0 || spores <= 0.0) { return vec4(light,dist); }
    for (int i = 0; i < 5; i++) {
        float k = float(i);
        if (i > 0) { k = 2.0*k-1.0; }
        float z = 6.0-1.73*(k-3.0)+0.77*max(3.0-k,0.0)*max(3.0-k,0.0);
        float depth = z-eye.z;
        float t = depth/ray.z;
        if (depth < 0.22 || t >= dist) { continue; }
        vec2 p = eye.xy+t*ray.xy;
        float fade = smoothstep(0.22,0.95,depth)*smoothstep(0.0,0.44,dist-t);
        fade *= smoothstep(0.0,0.68,p.y)*(1.0-smoothstep(10.0,17.0,p.y));
        if (fade < 0.001) { continue; }
        float pitch = streamPeriod(k)/176.0;
        float blur = min(0.084,0.063*abs(1.0-depth/focal));
        float aa = 0.84*px*depth/(1.08*pitch);
        light += fade*worldTrail(p,i,k,pitch,phase,blur,aa);
    }
    return vec4(light,dist);
}

void main() { fragColor = draw(v_texCoord); }
