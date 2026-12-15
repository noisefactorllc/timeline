#version 300 es
precision highp float;
uniform highp sampler2D inputTex;
uniform float time;
uniform float strike;
out vec4 fragColor;

// The source is the full-width mark. Continue its straight runs to the rails.
vec3 pigment(vec2 uv) {
    vec2 q=(uv-vec2(0.50,0.574))/0.567+vec2(0.5,0.512);
    vec2 inset=vec2(0.003);
    vec3 c=texture(inputTex,clamp(q,inset,1.0-inset)).rgb;
    return max(vec3(0.0),c-vec3(11.0/255.0));
}
void main(){
    vec2 uv=gl_FragCoord.xy/vec2(textureSize(inputTex,0));
    float beat=10.0*time;
    float x=2.0*abs(uv.x-0.5);
    float t=beat*0.62-0.08;
    float wave=1.0-x+0.08*sin(uv.y*28.0);
    float head=t-wave;
    float incoming=smoothstep(-0.043,0.043,head);
    float glint=exp(-abs(head)*19.0);
    float path=x-(beat-2.08)*0.79;
    float returnWave=exp(-9.6*abs(path));
    vec3 ink=pigment(uv);
    vec3 glow=vec3(0.0);
    vec2 d=vec2(0.0034,0.0);
    for(int i=0;i<16;i++){
        float j=float(i);
        float radius=sqrt((0.5+j)/16.0);
        d=mat2(-0.737369,0.67549,-0.67549,-0.737369)*d;
        glow+=pigment(uv+d*radius*vec2(3.8,7.0));
    }
    glow/=16.0;
    vec3 ground=vec3(11.0/255.0)*smoothstep(0.0,2.4,beat);
    float reveal=(glint*1.45+returnWave*1.05)*(1.0+0.35*strike);
    float line=max(ink.x,max(ink.y,ink.z));
    vec3 col=ground+ink*incoming+reveal*(0.98*glow+ink*0.5+line*vec3(0.83,0.64,0.39));
    fragColor=vec4(col,1.0);
}
