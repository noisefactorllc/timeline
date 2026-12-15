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
uniform highp sampler2D trailTex;
uniform highp sampler2D orbitTex;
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

float branchOffset(float u, float phase) {
    return 0.19*sin(5.0*u+phase)+0.077*sin(11.0*u-phase);
}

float knotAt(float u, float k, float phase) {
    float beat = 0.5+0.5*cos(4.0*u-phase+1.41*sin(2.0*u+phase+k));
    return smoothstep(0.15,0.91,beat);
}

vec3 plankton(vec3 color, vec3 eye, vec3 ray, float dist, float phase, float px) {
    vec3 result = color;
    if (spores <= 0.0 || ray.z <= 0.001) { return result; }
    float focal = 0.72+23.0*focus*focus;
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
        float period = streamPeriod(k);
        float pitch = period/176.0;
        vec3 band = bandSpace(p,k,period,phase);
        vec2 q = band.xy;
        float u = 6.28318530718*(q.x-1.7*current)/period-phase+2.4*k;
        float path = q.y-bandHeight(u,k,phase);
        if (abs(path) > 1.38) { continue; }
        float split = branchOffset(u,phase);
        float spine = path+0.61*split;
        float braid = path-split;
        float knot = knotAt(u,k,phase);
        float plume = exp(-11.0*spine*spine)*(0.21+0.79*knot);
        float thread = exp(-74.0*braid*braid)*(0.48+0.52*knot);
        float tint = 0.19*k+0.23*sin(u)+0.13*cos(phase+k)+0.08*path;
        float pulse = 0.52+0.48*sin(3.0*u-phase+0.7*k);
        result += spectrum(tint)*(0.003*plume+0.009*thread)*pulse*spores*fade*smoothstep(1.0,6.0,depth);

        // Look up neighbours along the untwisted band. Measure radii
        // in world space to keep the spark discs round through a bend.
        float reach = 0.33*band.z;
        float grid = q.x/pitch-advance(phase);
        int first = int(floor(grid-reach));
        int last = int(floor(grid+reach));
        for (int column = first; column <= last; column++) {
            int tile = int(floor(float(column)/176.0));
            int slot = column-176*tile;
            vec2 point = p-vec2(float(tile)*period,0.0);
            for (int lane = 0; lane < 8; lane++) {
                int strand = i*8+lane;
                ivec2 addr = ivec2(slot,strand*4);
                vec4 head = texelFetch(orbitTex,addr,0);
                float visibility = fade*head.z;
                vec2 delta = (point-head.xy)/pitch;
                float rr = dot(delta,delta);
                if (rr > 0.105 || visibility < 0.001) { continue; }
                vec2 id = vec2(float(slot),float(strand));

                // Circular Gaussian core and a softer concentric halo. Defocus spreads
                // the same light over a larger disc, with a pixel footprint for distant sparks.
                float a = hashCell(id+vec2(7.0,39.0));
                float b = hashCell(id+vec2(61.0,11.0));
                float c = hashCell(id+vec2(19.0,83.0));
                float beat = 3.0*phase+6.28318530718*a+1.6*k;
                float size = 0.023+0.028*c+0.050*pow(c,9.0);
                float blur = min(0.084,0.063*abs(1.0-depth/focal));
                float aa = min(0.092,0.82*px*depth/pitch);
                float width2 = size*size+blur*blur+aa*aa;
                float radius2 = rr/width2;
                float core = exp(-1.65*radius2);
                float haloLight = exp(-0.24*radius2)*(1.0-smoothstep(0.035,0.095,rr));

                float flicker = 0.5+0.5*cos(beat+2.0*sin(u));
                vec3 pigment = spectrum(head.w+0.18*(b-0.5));
                float energy = visibility*size*size/width2*(3.2+7.0*flicker*flicker);
                vec3 spark = (pigment+vec3(0.76))*core+pigment*0.21*haloLight;
                result = result*(1.0-0.52*visibility*core)+spark*energy;
            }
        }
    }
    return result;
}
vec4 draw(vec2 pixel) {
    vec4 sceneColor = texelFetch(reefTex,ivec2(pixel),0);
    ivec2 dims = ivec2(textureSize(trailTex,0));
    vec2 pos = pixel*vec2(dims)/resolution-vec2(0.5);
    ivec2 base = ivec2(floor(pos));
    vec3 light = vec3(0.0);
    float weight = 0.0;
    for (int j = 0; j < 2; j++) {
        for (int i = 0; i < 2; i++) {
            ivec2 tap = base+ivec2(i,j);
            vec4 path = texelFetch(trailTex,clamp(tap,ivec2(0),dims-ivec2(1)),0);
            vec2 f = vec2(1.0)-abs(pos-vec2(tap));
            float w = f.x*f.y/(1.0+4.0*abs(path.a-sceneColor.a));
            light += w*path.rgb;
            weight += w;
        }
    }
    float phase = 6.28318530718*fract(time);
    float px = max(1.0,1.28*resolution.y/resolution.x)/resolution.y;
    vec3 ray = sight((pixel-0.5*resolution)*px,phase);
    vec3 baseLight = plankton(sceneColor.rgb,camera(phase),ray,sceneColor.a,phase,px);
    return vec4(baseLight+light/max(0.08,weight),sceneColor.a);
}

void main() { fragColor = draw(gl_FragCoord.xy); }
