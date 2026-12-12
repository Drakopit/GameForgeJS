export const cosmos = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime, uSubject, uInclination, uActivity;
out vec4 outColor;

float hash(vec3 p) {
    p=fract(p*0.1031);
    p+=dot(p,p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
}
float noise(vec3 p) {
    vec3 i=floor(p), f=fract(p);
    f=f*f*(3.0-2.0*f);
    float a=mix(hash(i),hash(i+vec3(1,0,0)),f.x);
    float b=mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x);
    float c=mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x);
    float d=mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x);
    return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
float turbulence(vec3 p) {
    float value=0.0, weight=0.55;
    for(int i=0;i<4;i++){
        value+=noise(p)*weight;
        p=p*2.07+vec3(10.2,3.7,6.4);
        weight*=0.48;
    }
    return value;
}
vec3 stars(vec3 ray) {
    vec3 pos=ray*175.0;
    vec3 cell=floor(pos), delta=fract(pos)-0.5;
    float seed=hash(cell);
    float points=step(0.979,seed)*exp(-dot(delta,delta)*52.0)*(0.4+seed*1.9);
    float dust=turbulence(ray*6.0+vec3(2.6,2.2,1.2));
    float band=exp(-5.0*abs(dot(ray,normalize(vec3(0.42,0.63,0.66)))));
    vec3 cloud=vec3(0.09,0.035,0.17)*pow(dust,3.0)*band;
    return vec3(0.002,0.004,0.012)+cloud+points*mix(vec3(0.60,0.74,1.0),vec3(1.0,0.73,0.44),seed);
}
vec4 diskAt(vec3 p,vec3 ray) {
    float radius=length(p.xz);
    float cover=smoothstep(1.46,1.81,radius)*(1.0-smoothstep(4.05,5.15,radius));
    if(cover<=0.001)return vec4(0);
    float angle=atan(p.z,p.x);
    float speed=uTime*0.88/pow(radius,0.75);
    vec3 swirl=vec3(cos(angle+speed),sin(angle+speed),radius);
    float eddy=turbulence(swirl*vec3(7.8,7.8,11.0)+vec3(0.0,uTime*0.08,0.0));
    float filaments=0.52+0.48*sin(radius*24.0+eddy*7.0+angle*3.0);
    float heat=exp(-0.56*(radius-1.46));
    float front=dot(normalize(vec3(-p.z,0.0,p.x)), -ray);
    float boost=pow(1.0+front*0.32,3.0);
    vec3 amber=mix(vec3(0.59,0.10,0.06),vec3(1.55,0.54,0.12),heat);
    vec3 hot=mix(amber,vec3(2.5,1.57,0.91),pow(heat,2.3));
    float alpha=cover*(0.32+0.64*eddy);
    return vec4(hot*(0.27+1.5*eddy+0.38*filaments)*boost,alpha);
}
vec3 blackHole(vec2 uv) {
    float angle=radians(uInclination);
    vec3 origin=vec3(0,sin(angle)*9.2,cos(angle)*9.2);
    vec3 forward=normalize(-origin);
    vec3 right=normalize(cross(forward,vec3(0,1,0)));
    vec3 up=cross(right,forward);
    vec3 ray=normalize(forward+0.50*(right*uv.x+up*uv.y));
    vec3 pos=origin;
    vec3 light=vec3(0);
    float transmittance=1.0;
    float nearest=9.2;
    bool swallowed=false;
    for(int i=0;i<132;i++){
        float r=length(pos);
        nearest=min(nearest,r);
        if(r<0.69){swallowed=true;break;}
        if(r>15.0&&dot(pos,ray)>0.0)break;
        float stepSize=clamp(r*0.11,0.038,0.61);
        vec3 acceleration=-pos * (0.98/(r*r*r));
        ray=normalize(ray+stepSize*(acceleration-ray*dot(acceleration,ray)));
        vec3 next=pos+ray*stepSize;
        if(pos.y*next.y<0.0){
            vec3 at=mix(pos,next,pos.y/(pos.y-next.y));
            vec4 disk=diskAt(at,ray);
            light+=transmittance*disk.rgb*disk.a;
            transmittance*=1.0-disk.a;
        }
        pos=next;
    }
    if(!swallowed)light+=transmittance*stars(ray);
    else light*=0.98;
    float halo=exp(-abs(nearest-1.09)*3.7)*0.10;
    return light+vec3(1.0,0.46,0.18)*halo*transmittance;
}
vec3 stellar(vec2 uv) {
    float t=uTime;
    float activity=uActivity;
    float radius=uSubject<1.5?0.60:uSubject<2.5?0.73:0.50;
    vec3 hot=uSubject<1.5?vec3(2.8,0.96,0.24):uSubject<2.5?vec3(2.6,0.30,0.12):vec3(0.53,1.2,3.3);
    vec3 corona=uSubject<1.5?vec3(1.1,0.30,0.045):uSubject<2.5?vec3(1.35,0.13,0.16):vec3(0.13,0.52,1.7);
    float r=length(uv)/radius;
    float theta=atan(uv.y,uv.x);
    vec3 sky=stars(normalize(vec3(uv,1.0)));
    vec3 glow=vec3(0.0);
    if(r<1.0){
        vec3 n=vec3(uv/radius,sqrt(max(0.0,1.0-r*r)));
        vec3 moving;
        float spin=t*0.24, c=cos(spin), s=sin(spin);
        moving=vec3(n.x*c-n.z*s,n.y,n.x*s+n.z*c);
        float cells=turbulence(moving*24.0+vec3(0.0,t*0.095,0.0));
        float grain=pow(clamp(cells*1.16,0.0,1.0),1.55);
        float spot=smoothstep(0.64,0.81,noise(moving*7.3+vec3(3.7,0.8,6.2)));
        float limb=0.28+0.72*pow(n.z,0.48);
        glow=hot*(0.24+1.2*grain)*limb*(1.0-0.58*spot);
        glow+=corona*exp(-abs(r-0.994)*135.0)*0.50;
    }else{
        float height=r-1.0;
        vec3 twisted=vec3(cos(theta+height*1.6),sin(theta+height*1.6),height);
        float winds=turbulence(twisted*vec3(13,13,8)+vec3(t*0.045,0,-t*0.42));
        float filaments=pow(0.5+0.5*sin(theta*21.0+height*7.0+3.3*winds),4.0);
        float plume=pow(clamp(winds*1.18,0.0,1.0),2.1)*exp(-height*4.7);
        float archAngle=theta-0.22*sin(t*0.24);
        float arcs=pow(0.5+0.5*cos(archAngle*5.0),18.0);
        float archRadius=0.12+0.12*sin(archAngle*13.0+t*0.5);
        float loops=arcs*exp(-46.0*abs(height-archRadius))*smoothstep(0.0,0.055,height);
        glow=corona*(plume*(0.44+filaments)*activity+loops*1.25*activity+exp(-height*21.0)*0.18);
        sky+=glow;
        return sky;
    }
    return glow;
}
void main(){
    vec2 uv=(gl_FragCoord.xy*2.0-uResolution)/uResolution.y;
    vec3 light=uSubject<0.5?blackHole(uv):stellar(uv);
    light=light*max(0.0,1.0-0.11*dot(uv,uv));
    outColor=vec4(pow(1.0-exp(-max(light,vec3(0.0))*1.0),vec3(0.88)),1.0);
}
`;
