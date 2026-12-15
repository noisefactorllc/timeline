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
uniform highp sampler2D boundsTex;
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

// A black crystal is the intersection of four pairs of diagonal planes.
// Defer the optical work until the nearest facet is known.
struct Hit {
    float t;
    int index;
};

vec4 diagonals(vec3 p) {
    return vec4(p.x+p.y,p.x-p.y,-p.x+p.y,-p.x-p.y)+vec4(p.z);
}

Hit crystal(Hit best, vec3 eye, vec3 ray, int index) {
    vec4 sphere = texelFetch(shapeTex,ivec2(0,index),0);
    vec3 delta = eye-sphere.xyz;
    float along = clamp(-dot(delta,ray),0.0,best.t);
    vec3 gap = delta+ray*along;
    if (dot(gap,gap)>sphere.w) { return best; }
    vec4 U = texelFetch(shapeTex,ivec2(1,index),0);
    vec4 V = texelFetch(shapeTex,ivec2(2,index),0);
    vec4 W = texelFetch(shapeTex,ivec2(3,index),0);
    vec3 o = vec3(dot(delta,U.xyz),dot(delta,V.xyz),dot(delta,W.xyz));
    vec3 d = vec3(dot(ray,U.xyz),dot(ray,V.xyz),dot(ray,W.xyz));
    vec4 a = diagonals(o);
    vec4 b = diagonals(d);
    vec4 ib = vec4(1.0)/(b+vec4(0.00000001));
    vec4 nearT = (-sign(b)-a)*ib;
    vec4 farT = (sign(b)-a)*ib;
    float t = max(max(nearT.x,nearT.y),max(nearT.z,nearT.w));
    if (t<0.001 || t>=best.t || t>min(min(farT.x,farT.y),min(farT.z,farT.w))) { return best; }
    return Hit(t,index);
}

bool intersectsBranch(vec3 eye, vec3 inv, float limit, int row) {
    vec3 a = (texelFetch(boundsTex,ivec2(0,row),0).xyz-eye)*inv;
    vec3 b = (texelFetch(boundsTex,ivec2(1,row),0).xyz-eye)*inv;
    vec3 lo = min(a,b);
    vec3 hi = max(a,b);
    return max(0.0,max(lo.x,max(lo.y,lo.z))) <= min(limit,min(hi.x,min(hi.y,hi.z)));
}

const float tau=6.283185307;
vec3 spectrum(float x) {
    float u=hue+0.39*x+0.08*signal;
    vec3 rgb=0.5+0.5*cos(tau*(vec3(u)+vec3(0.0,0.67,0.33)));
    return 0.008+rgb*rgb*rgb;
}
vec3 rotX(vec3 p,float q) { p.yz=spin(p.yz,q); return p; }
vec3 rotY(vec3 p,float q) { p.zx=spin(p.zx,q); return p; }
vec3 rotZ(vec3 p,float q) { p.xy=spin(p.xy,q); return p; }

Hit shoot(vec3 eye, vec3 ray) {
    Hit hit=Hit(90.0,-1);
    vec3 inv=1.0/(ray+vec3(0.0000001));
    for(int group=0;group<12;group++){
        if(!intersectsBranch(eye,inv,hit.t,180+group)) continue;
        for(int chunk=0;chunk<3;chunk++){
            int cell=group*3+chunk;
            if(!intersectsBranch(eye,inv,hit.t,144+cell)) continue;
            for(int g=0;g<4;g++){
                int k=cell*4+g;
                if(!intersectsBranch(eye,inv,hit.t,k)) continue;
                for(int l=0;l<8;l++) hit=crystal(hit,eye,ray,k*8+l);
            }
        }
    }
    return hit;
}
// Convolve each strip with the reflected pixel cone. A polished bevel
// can turn through an entire light source inside a single pixel.
float stripLight(float distanceToStrip, float width, float spread) {
    float filtered = width+spread;
    return exp(-abs(distanceToStrip)/filtered)*width/filtered;
}

vec3 studio(vec3 r, float phase, float spread) {
    float az = r.x+0.43*r.z+0.28*sin(phase);
    float band = r.y+0.21*r.x-0.16*r.z;
    float soft = exp(-9.0*abs(band-0.54));
    float strip = stripLight(band-0.54,0.00465,spread)+0.62*stripLight(band-0.59,0.00313,spread);
    float blade = stripLight(az+0.21,0.0082,spread)*smoothstep(-0.3,0.5,r.y);
    // A broad, shaded source gives the facets a silver shoulder between glints.
    float panel = smoothstep(0.08,0.14+spread,band)*(1.0-smoothstep(0.14,0.47,band));
    float ribs = 0.67+0.33*cos(33.0*az)/(1.0+360.0*spread*spread);
    vec3 pearl = vec3(0.46,0.67,0.98)*panel*ribs*(0.074+0.14*smoothstep(-0.38,0.1,az));
    return pearl+vec3(0.61,0.76,1.0)*(0.043*soft+4.6*strip+5.8*blade)
        +spectrum(0.36+0.19*r.x)*(0.11*stripLight(r.y+0.32,0.0256,spread)+2.1*stripLight(az-0.53,0.00658,spread));
}
// Long strip lamps on opposite faces of the glasshouse.
vec3 lamps(vec3 p,vec3 r,float phase) {
    float t=r.x+0.32*r.y+0.27*sin(phase)+0.065*p.z;
    float b=r.y-0.35*r.x+0.26*r.z+0.062*p.y;
    float q=t+b*0.6;
    float bands=abs(fract(5.0*q)-0.5);
    float mask=0.2+0.8*smoothstep(-0.47,0.44,sin(4.1*r.z+phase+2.2*t));
    return spectrum(0.37+b*0.49+0.24*r.z)*(0.027+0.82*exp(-3.0*abs(b+0.39))*
          (0.35+0.65*cos(27.0*t)*cos(27.0*t))+1.48*exp(-40.0*bands)*mask)
         +spectrum(-0.48+t*0.33)*(1.4*exp(-12.0*abs(q+0.28))+0.31*exp(-4.5*abs(b-0.68)));
}
vec3 shade(Hit hit,vec3 ray,vec3 p,float phase,float footprint) {
    vec3 delta=p-texelFetch(shapeTex,ivec2(0,hit.index),0).xyz;
    vec4 U=texelFetch(shapeTex,ivec2(1,hit.index),0);
    vec4 V=texelFetch(shapeTex,ivec2(2,hit.index),0);
    vec4 W=texelFetch(shapeTex,ivec2(3,hit.index),0);
    vec3 q=vec3(dot(delta,U.xyz),dot(delta,V.xyz),dot(delta,W.xyz));
    vec3 f=abs(q)*vec3(W.w,V.w,W.w*0.71);
    float bevel=max(W.w*0.049,0.66*footprint);
    vec3 plane=sign(q)*smoothstep(vec3(0.0),vec3(bevel),f);
    vec3 n=normalize(plane.x*U.xyz+plane.y*V.xyz+plane.z*W.xyz+vec3(1e-7));
    float facing=clamp(-dot(ray,n),0.0,1.0);
    float fr=pow(1.0-facing,4.0);
    float edge=min(f.x,min(f.y,f.z))*max(0.24,facing);
    float line=stripLight(edge,0.0045+0.015*W.w,footprint*0.48);
    float slice=0.2*p.y+0.37*p.x-0.19*p.z;
    float wave=0.5+0.5*cos(slice*3.0-3.0*phase+2.8*U.w);
    float hueCycle=0.44*sin(slice+phase)+0.19*U.w+0.27*cos(phase*2.0+0.67*p.z);
    vec3 tone=spectrum(hueCycle);
    vec3 rim=spectrum(hueCycle+0.39+0.28*wave);
    vec3 reflection=reflect(ray,n);
    float spread=0.023*min(1.0,footprint/W.w)+0.017*line;
    vec3 sky=studio(reflection,phase,spread);
    vec3 lacquer=lamps(p,reflection,phase);
    float shine=0.35+0.65*wave;
    vec3 col=(sky*0.68+lacquer*(0.09+0.34*shine))*(0.22+0.56*fr+0.2*strike);
    // Trace the second face of the cut crystal. Total internal reflection
    // catches the coloured ribs on its opposite side.
    vec3 inside=refract(ray,n,0.62);
    vec3 d=vec3(dot(inside,U.xyz),dot(inside,V.xyz),dot(inside,W.xyz));
    vec4 planes=diagonals(d);
    vec4 exitT=(vec4(1.0)-diagonals(q)*sign(planes))/max(abs(planes),vec4(0.000001));
    float dist=max(0.0,min(min(exitT.x,exitT.y),min(exitT.z,exitT.w)));
    vec3 exitP=q+dist*d;
    vec3 back=normalize(U.xyz*sign(exitP.x)+V.xyz*sign(exitP.y)+W.xyz*sign(exitP.z));
    vec3 bounce=reflect(inside,back);
    float critical=1.0-smoothstep(0.735,0.80,dot(inside,back));
    float diam=dist/max(0.01,W.w);
    vec3 density=exp(-(vec3(3.6)-1.82*tone)*diam);
    float innerEdge=min(abs(exitP.x),min(abs(exitP.y),abs(exitP.z)));
    float filament=stripLight(innerEdge,0.021,footprint*0.64/W.w);
    float strata=0.5+0.5*sin(14.0*(q.x+q.z)+8.0*q.y+U.w*4.7);
    float silver=pow(strata,13.0)*(1.0-smoothstep(0.035,0.22,footprint/W.w));
    vec3 caustic=lamps(p+inside*dist,bounce,phase);
    col+=density*(caustic*(0.32+0.69*critical)+rim*(1.49*filament+0.11*silver+0.048));
    float run=exp(-19.0*abs(q.y-0.77*sin(phase*3.0+slice)));
    vec3 fire=mix(tone,rim,0.32+0.32*q.y);
    col+=fire*(0.007+0.085*fr+0.10*wave*wave+0.034*silver)*(0.5+0.58*strike);
    col+=(fire+vec3(0.06,0.027,0.09))*(0.26+1.31*wave*wave+0.76*strike+run*4.5)*line;
    col+=rim*0.19*run*(0.31+wave);
    return col;
}

float cloud(vec2 p){
    float n=noise2(p);
    p=spin(p*2.16,0.46)+7.5;
    n+=0.51*noise2(p);
    p=spin(p*2.09,0.46)+7.5;
    n+=0.26*noise2(p);
    n+=0.125*noise2(p*2.24+8.0);
    return n*0.53;
}
vec3 heavens(vec3 v,float t,vec2 uv){
    vec2 q=vec2(v.x+0.39*v.z,v.y-0.51*v.z);
    float a=cloud(q*3.7+vec2(0.11*sin(t),0.14*cos(t)));
    float b=cloud(spin(q,0.42)*7.0+2.5*a);
    float gas=pow(max(0.0,a*0.69+b*0.44),4.0);
    float light=0.012+0.16*gas;
    vec3 veil=spectrum(a+0.61*b-0.55+0.08*sin(t))*light*0.57;
    vec3 sky=vec3(0.0015,0.0011,0.006)+veil;
    // Fine drifting clouds cut filaments through the emission nebula.
    float cloudline=exp(-21.0*abs(b+0.29*a-0.67));
    sky+=spectrum(0.67+0.54*a)*(0.002+0.053*cloudline)*gas;
    return sky;
}

// Small suspended sources resolve against scene depth, with fainter rails
// along the path the camera follows between the rotating crowns.
vec3 motes(vec2 uv,float depth,float t,float px){
    vec3 l=vec3(0.0);
    for(int i=0;i<6;i++){
        float f=float(i);
        float fraction=fract(f/6.0-time);
        float z=1.2+fraction*37.0;
        float scale=0.6*z;
        vec2 plane=spin(uv,0.55*sin(t)+1.7*f+roll*t)*scale;
        plane+=vec2(0.68*sin(t+f),0.41*cos(t+f));
        vec2 cell=floor(plane);
        float r=hashCell(cell+117.0*f);
        vec2 center=0.23+0.54*vec2(hashCell(cell+4.0*f),hashCell(cell+92.0*f));
        vec2 delta=fract(plane)-center;
        float lens=1.0/(0.1+z);
        float width=max(0.009+0.031*pow(r,9.0)+0.21*lens*lens,scale*px*0.67);
        float fade=smoothstep(0.0,0.09,fraction)*(1.0-smoothstep(0.72,1.0,fraction))*(1.0-smoothstep(depth-0.42,depth+0.42,z));
        float d=dot(delta,delta);
        float flash=pow(0.5+0.5*cos(6.283*r+4.0*t),7.0);
        float energy=(0.12+0.88*r)*(0.014+0.026*flash)/width;
        vec3 c=spectrum(0.73*r+0.45*sin(f+t));
        float tail=exp(-abs(delta.x*0.93+delta.y*0.37)/width-abs(delta.y)*11.0);
        l+=fade*energy*((0.05+flash+0.68*snare)*(0.27+c)*exp(-d/(width*width))+
                    c*(0.035*exp(-d*68.0)+0.48*tail*flash));
    }
    return l;
}
// Trace instanced flowers on a pair of counter-rotating orbits. The flowers
// fit inside disjoint angular sectors, so only one per orbit can meet a ray.
vec3 orrery(vec3 cameraRay,vec2 screen,float t,float dolly,float px,inout float depth){
    vec3 light=vec3(0.0);
    float turn=atan(screen.y,screen.x);
    vec2 path=cameraRay.xy/max(cameraRay.z,0.05);
    for(int layer=0;layer<2;layer++){
        float k=float(layer);
        float stepAngle=tau/(6.0+6.0*k);
        float drift=(1.0-3.0*k)*t+0.23*sin(2.0*t+k);
        float sector=floor((turn-drift)/stepAngle+0.5);
        float a=sector*stepAngle+drift;
        float z=k*6.0+2.25*sin(3.0*a+2.0*t);
        float radius=10.4+7.6*k+0.5*strike;
        float extent=0.59-0.054*k;
        vec3 origin=vec3(-radius,0.0,-dolly-z)/extent;
        vec3 dir=rotZ(cameraRay,-a);
        vec3 near=origin-dir*dot(origin,dir);
        float wobble=0.65*sin(3.0*a+t);
        if(dot(near,near)<72.0){
            float precession=3.0*t+1.37*k;
            origin=rotZ(rotY(rotX(origin,wobble),0.38+0.61*cos(t+a)),precession);
            dir=rotZ(rotY(rotX(dir,wobble),0.38+0.61*cos(t+a)),precession);
            Hit copyHit=shoot(origin,dir);
            if(copyHit.index>=0 && copyHit.t*extent<depth){
                vec3 at=origin+dir*copyHit.t;
                vec3 jewel=shade(copyHit,dir,at,t+1.2+1.25*k,copyHit.t*px);
                light=(layer==0 ? jewel.gbr : jewel.brg)*(0.89-k*0.09)+0.14*jewel;
                depth=copyHit.t*extent;
            }
        }
    }
    // Fine light trails in the orbital planes.
    for(int i=0;i<3;i++){
        float f=float(i);
        float phase=6.0*turn+2.0*t+2.0944*f;
        float z=1.45*cos(phase)+0.6;
        float r=length(path)*(dolly+z);
        float d=abs(r-9.95-1.38*sin(phase)-0.5*strike);
        float spark=pow(max(0.0,cos(phase*2.0-t*6.0)),12.0);
        float line=stripLight(d,0.021,dolly*px)+0.061*exp(-2.0*d);
        light+=spectrum(0.4*f+0.58*cos(phase))*line*(0.25+2.2*spark)*
            smoothstep(dolly+z-0.5,dolly+z+0.5,depth*cameraRay.z);
    }
    return light;
}

vec4 draw(vec2 pixel){
    float t=tau*fract(time);
    vec2 uv=(2.0*pixel-resolution)/resolution.y;
    bool finale=form>5.5;
    vec2 v=spin(uv,roll*t+0.17*sin(t+2.0*angle));
    float yaw=angle+orbit*sin(t);
    float pitch=tilt+0.27*cos(2.0*t);
    float dolly=distanceCam+2.6*cos(t)-0.7*strike;
    if(finale) dolly=distanceCam+13.5*smoothstep(0.10,0.92,0.5-0.5*cos(t))-0.57*strike;
    vec3 eye=vec3(0.0,0.0,-dolly);
    vec3 ray=normalize(vec3(v,1.92-0.13*dot(v,v)));
    vec3 cameraRay=ray;
    if(form>1.5 && form<2.5){
        eye=vec3(0.31*sin(t),0.29*cos(t),-0.95);
        ray=normalize(vec3(v+vec2(0.17*cos(t),0.15*sin(t)),1.21+0.24*cos(t)-0.1*dot(v,v)));
    }else{
        eye=rotY(rotX(eye,pitch),yaw);
        ray=rotY(rotX(ray,pitch),yaw);
    }
    float px=1.0/resolution.y;
    Hit hit=shoot(eye,ray);
    vec3 p=eye+ray*hit.t;
    vec3 color;
    if(hit.index>=0){
        color=shade(hit,ray,p,t,hit.t*px);
        if(!finale) color*=1.0-smoothstep(21.0,44.0,hit.t);
    }else{
        color=heavens(ray,t,uv);
        if(finale){
            vec3 copies=orrery(cameraRay,v,t,dolly,px,hit.t);
            color=copies+(hit.t>89.0?color:vec3(0.0));
        }
    }
    // A breathing sun behind the petals, with a split diffraction corona.
    float r=length(uv);
    float iris=0.17+0.09*sin(t*2.0)+0.065*strike;
    float rim=abs(r-iris);
    vec3 solar=spectrum(0.85+0.44*sin(t));
    float sun=smoothstep(dolly-0.38,dolly+0.52,hit.t);
    float spokes=pow(max(0.0,cos(12.0*atan(uv.y,uv.x)+2.0*t+5.0*r)),6.0);
    color+=sun*(solar*(0.021+0.082*spokes)*exp(-2.7*r)+solar*0.6*exp(-98.0*rim)+
        (solar+vec3(0.5))*0.014/(0.003+7.0*r*r));
    color+=motes(uv,hit.t,t,px)*(finale?0.64:1.0);
    return vec4(color,hit.t);
}
void main(){fragColor=draw(gl_FragCoord.xy);}
