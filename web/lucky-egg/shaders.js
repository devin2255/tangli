export const SCREEN_VERTEX = `#version 300 es
void main(){gl_Position=vec4(vec2(ivec2(gl_VertexID<<1,gl_VertexID)&ivec2(2))*2.-1.,0.,1.);}`;

export const POND_FRAGMENT = `#version 300 es
precision highp float;
out vec4 pixel;
uniform sampler2D backdrop, padMap, fishMap;
uniform vec2 size;
uniform vec3 anchor;
uniform int shape; // 0 egg, 1 pod, 2 lotus
uniform vec4 leaf; // xy offset, width, opacity
uniform vec4 stress;
uniform vec3 bubble;  // xy center and release progress
uniform vec3 look;    // koi xy and angle
uniform float time;
uniform float fishWidth;
uniform vec4 waves[4]; // location, age, intensity

mat2 turn(float a){
  float c=cos(a),s=sin(a);
  return mat2(c,s,-s,c);
}
float sq(float x){return x*x;}
float smoothMin(float a,float b,float k){
  float x=clamp(.5+.5*(b-a)/k,0.,1.);
  return mix(b,a,x)-k*x*(1.-x);
}

vec2 ripples(vec2 p){
  vec2 offset=vec2(0.);
  for(int i=0;i<4;i++){
    float age=waves[i].z;
    if(age<0.||age>3.5) continue;
    vec2 delta=(p-waves[i].xy)*vec2(1.,1.74);
    float r=length(delta);
    float d=r-2.14*age;
    float amp=waves[i].w*smoothstep(0.,.14,age)*exp(-age*1.4-sq(d*1.85));
    offset+=delta/(r+.09)*amp*(cos(d*24.)+.7*cos(d*9.));
  }
  return offset;
}
vec3 scene(vec2 p,vec2 flow){
  vec2 uv=(p*anchor.z+vec2(anchor.x,size.y-anchor.y))/size;
  uv.y=1.-uv.y;
  vec2 wave=vec2(sin(uv.y*59.+time*.91),sin(uv.x*28.+uv.y*52.-time*.87));
  vec2 drift=vec2(.0013,.0017)*wave;
  float mid=1.-smoothstep(.16,.41,abs(uv.x-.5));
  uv+=drift*(.13+mid)+.013*vec2(flow.x,-flow.y);
  vec3 lake=texture(backdrop,uv).rgb;
  lake+=vec3(.09,.31,.24)*(.15+.13*wave.x)*mid;
  lake+=vec3(.4,.88,.745)*(flow.y*.18+flow.x*.12+dot(flow,flow)*.237);
  if(leaf.w<.001)return lake;
  vec2 d=p-leaf.xy;
  vec2 st=d/vec2(leaf.z,leaf.z*.435);
  vec2 below=(d-vec2(.17,-.24))/vec2(leaf.z,leaf.z*.405);
  float dist=length(below);
  float shade=smoothstep(.29,.60,dist);
  lake*=mix(1.,.34+.66*shade,leaf.w);
  // A low, broken line of reflected green along the waterline of the pad.
  float side=1.-smoothstep(-.15,.04,below.y);
  float reflected=dist+.008*sin(st.x*41.+time*1.4)+.004*sin(st.x*109.-time*2.);
  lake+=leaf.w*side*vec3(.38,.71,.25)*(.145*exp(-sq((reflected-.491)*94.))+.065*exp(-sq((reflected-.524)*120.)));
  if(abs(st.x)<.5&&abs(st.y)<.5){
    vec4 pad=texture(padMap,vec2(st.x+.5,.5-st.y));
    vec3 leafColor=pad.rgb*vec3(.94,1.02,1.04);
    float intact=1.-smoothstep(.0,.44,stress.z);
    vec2 base=p-vec2(.08,-1.17);
    float contact=shape==0 ? exp(-sq(base.x*1.89)-sq((base.y+.08)*8.2)) : exp(-sq(base.x*1.26)-sq((base.y+.042)*4.86));
    float shadow=shape==0 ? exp(-sq((base.x-.52)*1.18)-sq((base.y+.16)*3.45)) : exp(-sq((base.x-.48)*.98)-sq((base.y+.085)*2.95));
    leafColor*=1.-(.48*shadow+.69*contact)*intact;
    leafColor+=vec3(.064,.047,.006)*max(0.,st.y);
    lake=mix(lake,leafColor,pad.a*leaf.w);
  }
  return lake;
}
float jellyShape(vec2 p,vec2 axes,float wobble,float spread){
  vec2 n=p/axes;
  n.x*=1.+.15*n.y;
  n.y+=wobble*.05*sin(5.*n.x+3.*n.y);
  float d=length(n)-1.;
  d+=wobble*(sin(7.*n.x+4.*n.y)*.024+sin(n.y*8.-n.x*4.)*.022);
  // Round lobes form where the heavier water pushes out at the base.
  float l=length((n-vec2(-.94,-.45))*vec2(1.6,1.07))-.205;
  float r=length((n-vec2(.925,-.415))*vec2(1.11,.94))-.245;
  float k=.14;
  return smoothMin(d,min(l,r)+1.-spread,k);
}
void main(){
  vec2 p=(gl_FragCoord.xy-vec2(anchor.x,size.y-anchor.y))/anchor.z;
  vec2 ripple=ripples(p);
  vec3 color=scene(p,ripple);
  gl_FragDepth=1.;
  float t=stress.z;
  float release=bubble.z;
  if(t>=0. && release<.999){
    vec2 d=p-bubble.xy;
    float spread=smoothstep(.24,1.67,t);
    float wobble=sin(t*11.)*(1.06*exp(-t*.9)+.14)+sin(time*3.)*.25;
    vec2 axes=vec2(.87+.67*spread+.10*wobble+.24*stress.y,1.08-.35*spread-.063*wobble-.19*stress.y);
    axes*=mix(vec2(.57,.75),vec2(1.),smoothstep(.01,.34,t));
    axes*=vec2(1.-.48*release,1.+.38*release)*(1.-smoothstep(.47,1.,release));
    if(abs(d.x)<axes.x*1.7&&abs(d.y)<axes.y*1.5){
      float sd=jellyShape(d,axes,wobble,spread);
      vec2 q=d/axes;
      if(sd<.0){
        vec2 dir=normalize(vec2(jellyShape(d+vec2(.006,0.),axes,wobble,spread)-sd,
                                jellyShape(d+vec2(0.,.006),axes,wobble,spread)-sd)+.0000001);
        float z=sqrt(max(0.,1.-sq(max(0.,1.+sd))));
        // Depth lets the bubble sit between the front and back petals.
        if(shape==2) gl_FragDepth=.5-.11*mix(-3.8,.42+1.30*z,smoothstep(.12,.82,t));
        vec3 normal=normalize(vec3(dir*(1.-z*z),z*.94));
        float rim=pow(1.-z,1.32);
        vec2 refractP=bubble.xy+d*(.76-.62*rim)-vec2(.088,-.16);
        vec3 behind=scene(refractP,ripple);
        vec3 ink=vec3(.0,.315,.294);
        vec3 water=mix(behind*vec3(.7,.9,1.03),ink,.36);
        water+=vec3(.035,.145,.214)*(.78-q.y*.46);
        water+=vec3(.31,.38,.26)*exp(-sq((sd+.18)*8.5))*max(0.,-dir.y+.2);
        float radial=atan(dir.y,dir.x);
        float fan=sin(radial*17.+.42*sin(36.*radial+time)+.45*time);
        water+=vec3(.19,.25,.16)*exp(-sq((sd+.25+fan*.04)*11.))*max(0.,-.1-dir.y)*(.51+.49*fan);
        water*=1.-.72*exp(-sq((sd+.048)*31.));
        // The fish is composited below the specular surface of the water.
        vec2 fp=turn(look.z)*(p-look.xy);
        vec2 fishUV=fp/fishWidth+.5;
        if(min(fishUV.x,fishUV.y)>0. && max(fishUV.x,fishUV.y)<1.){
          vec4 fish=texture(fishMap,vec2(fishUV.x,1.-fishUV.y));
          vec4 shadow=texture(fishMap,vec2(fishUV.x-.029,1.-fishUV.y-.0455));
          water*=1.-.34*shadow.a*smoothstep(.1,.74,t);
          water=mix(water,fish.rgb*vec3(1.,1.,.98),fish.a*smoothstep(.07,.60,t)*(1.-smoothstep(.085,.475,release)));
        }
        float sky=smoothstep(.26,.88,normal.y+normal.x*-.28);
        vec3 reflection=mix(vec3(.03,.31,.33),vec3(.8,1.,1.),sky);
        water=mix(water,reflection,.51*rim+.24*sky);
        float highlight=dot(normal,normalize(vec3(-.44,.66,.7)));
        float secondary=dot(normal,normalize(vec3(.36,-.76,.53)));
        water+=vec3(1.,1.,.9)*(.86*pow(max(0.,highlight),145.)+.69*pow(max(0.,secondary),155.));
        float arc=exp(-sq((sd+.105)*44.))*smoothstep(.39,.94,dir.y*.95-dir.x*.5);
        water+=vec3(.98,1.,1.)*(.64*arc+.48*exp(-sq((sd+.018)*81.)));
        water+=vec3(.30,.62,.56)*pow(1.-z,3.);
        color=mix(color,water,smoothstep(0.,.016,-sd));
      }else{
        color*=1.-exp(-sd*15.)*.32;
      }
    }
  }
  pixel=vec4(color,1.);
}`;

export const EGG_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=1) in vec3 center;
layout(location=2) in vec4 info;
uniform vec2 size;
uniform vec3 anchor;
uniform vec4 stress;
uniform sampler2D deformation;
uniform vec2 toUV;
uniform bool filling;
uniform vec2 tilt;
uniform float seed;
out vec3 base;
out vec3 norm;
out vec4 material;
out float seam;
out float hollow;
mat2 spin(float rad) {
  float a=cos(rad), b=sin(rad);
  return mat2(a,b,-b,a);
}
vec3 egg(vec3 p) {
  return p*vec3(1.-.155*p.y,1.29,1.-.155*p.y);
}
vec4 field(vec3 p) {
  return textureLod(deformation,p.xy*toUV+.5,0.);
}
vec3 press(vec3 p) {
  vec4 d=field(p);
  p.xy+=d.xy;
  p.z*=stress.w+d.z*smoothstep(-.09,.32,p.z);
  p.xz=spin(tilt.x)*p.xz;
  p.yz=spin(tilt.y)*p.yz;
  return p;
}
// Transform two surface tangents so that the light follows the moving
// depression, including where the fingers squeeze the sides of the egg.
vec3 deformedNormal(vec3 p, vec3 n) {
  vec3 ref=abs(n.y)<.9 ? vec3(0.,1.,0.) : vec3(1.,0.,0.);
  vec3 dx=normalize(cross(ref,n))*.055,dy=cross(n,dx);
  return normalize(cross(press(p+dx)-press(p-dx),press(p+dy)-press(p-dy)));
}
void main(){
  float rnd=fract(info.x*36.3+seed);
  float age=stress.z;
  vec3 root=egg(center);
  vec3 q=press(root);
  float damage=smoothstep(.012+info.x*.095,.74,field(root).w);
  vec3 p=egg(point);
  vec4 wax=field(p);
  float wet=smoothstep(.21,.87,wax.w)*(1.-smoothstep(.0,.7,info.w));
  hollow=-wax.z*smoothstep(.04,.68,p.z);
  vec3 normal=normalize(vec3(point.x, (point.y+.155*(1.-2.*point.y*point.y))/1.29,point.z));
  normal=deformedNormal(p,normal);
  p=press(p)-.031*info.y*normal;
  if(filling) {
    // Both sides of a seam sample the same gel surface. Let it rise in the
    // gap but stay below the curled edges of the wax.
    p+=normal*(.022*wet);
    p.z-=.052-.042*wet;
  } else {
    // Lift one lip of each fragment. This tilts its highlight as the
    // opposite edge remains in contact with the compressed core.
    vec2 edge=vec2(cos(info.x*31.),sin(info.x*31.));
    float curl=damage*damage*(.065+.115*rnd);
    float lift=curl*max(.0,.14+dot(p.xy-q.xy,edge));
    p=mix(p,q,damage*(.04+stress.x*.13));
    p+=(damage*(.009+rnd*.018)+lift)*normal;
    normal=normalize(normal-vec3(edge*curl,0.));
  }
  float delay=.012+.235*(1.-damage)+rnd*.132;
  float t=max(0.,age-delay);
  float rest=.37+.33*rnd;
  float life=1.-smoothstep(rest+.26,rest+.7+.52*info.x,t);
  if(t>0.){
    // A sideways impulse, then a small bounce as the shell hits the leaf.
    float s=1.-exp(-t*(2.6+3.1*info.x));
    float layer=fract(rnd*65.1);
    float dx=(q.x+.52*(layer-.5))*(1.35+info.x*1.05)+.45*(rnd-.5);
    float dy=-1.24+(layer-.52)*1.31;
    float v=clamp(t/rest,0.,1.);
    vec3 goal=vec3(dx,dy,.55-layer*1.4);
    float jump=(1.-v)*v*(.47+2.31*info.x+1.15*q.y);
    float hop=max(0.,t-rest);
    float bounce=.27*abs(sin(hop*17.))*exp(-hop*6.);
    vec3 drift=mix(q,goal,vec3(s,v*v,s));
    drift.y+=jump+bounce;
    drift.x+=t*.33*dx;
    mat2 rx=spin(s*(5.+10.*rnd)+bounce);
    mat2 ry=spin(s*(8.*info.x-4.)+hop);
    mat2 rz=spin(s*(6.*layer-3.));
    vec3 rel=(p-q)*life*(1.-.17*s);
    rel.yz=rx*rel.yz; rel.xz=ry*rel.xz; rel.xy=rz*rel.xy;
    normal.yz=rx*normal.yz; normal.xz=ry*normal.xz;normal.xy=rz*normal.xy;
    p=drift+rel;
  }
  base=point;
  norm=normal;
  material=vec4(info.y,info.z,damage,rnd);
  seam=info.w;
  vec2 centerClip=vec2(anchor.x,size.y-anchor.y);
  gl_Position=vec4((centerClip+anchor.z*p.xy)/size*2.-1.,-.22*p.z,1.);
}`;

export const EGG_FRAGMENT = `#version 300 es
precision highp float;
in vec3 base;
in vec3 norm;
in vec4 material;
in float seam;
in float hollow;
uniform sampler2D printMap;
uniform bool filling;
uniform vec4 stress;
uniform float time;
out vec4 pixel;
float hash(vec2 p){
  vec3 t=fract(p.xyx*vec3(.1031,.1030,.0973));
  t+=dot(t,t.yzx+33.33);
  return fract((t.x+t.y)*t.z);
}
float foil(vec2 uv, float scale, float limit){
  vec2 q=uv*scale;
  float h=hash(floor(q));
  float d=length(fract(q)-.5);
  return step(limit,h)*(1.-smoothstep(.055,.20,d+hash(floor(q*10.))*.051-.08*hash(floor(q+8.))));
}
void main(){
  vec3 p=normalize(base);
  if(p.z<-.155)discard;
  vec3 n=normalize(norm);
  bool inside=!gl_FrontFacing;
  if(inside)n=-n;
  vec3 light=normalize(vec3(-.52,.74,.64));
  vec3 eye=vec3(0.,0.,1.);
  if(filling){
    float rim=pow(1.-abs(n.z),2.);
    float bead=1.-smoothstep(.0,.16,seam);
    float glint=pow(max(0.,dot(n,normalize(light+eye))),32.);
    vec3 water=mix(vec3(.015,.18,.19),vec3(.22,.86,.77),.32+.31*dot(n,light)+.33*rim);
    water+=vec3(.51,.98,.96)*(.12+.37*glint+.13*rim)*bead;
    pixel=vec4(water,1.);
    return;
  }
  vec2 coord=vec2(atan(p.x,p.z),asin(clamp(p.y,-1.,1.)));
  vec2 uv=coord*vec2(.604,-.548)+vec2(.493,.456);
  vec3 pigment=texture(printMap,clamp(uv,0.,1.)).rgb;
  vec2 fade=smoothstep(vec2(0.),vec2(.025),min(uv,1.-uv));
  pigment=mix(vec3(1.),pigment,fade.x*fade.y);
  float grain=hash(floor(coord*547.))-.5;
  float gold=foil(coord,6.,.89)+foil(coord,16.,.91)+foil(coord,36.,.945);
  float red=smoothstep(.18,.68,pigment.r-pigment.g);
  gold*=1.-red;
  float ink=smoothstep(.16,.42,pigment.r-pigment.b)*(1.-smoothstep(.28,.56,pigment.r-pigment.g));
  float diffuse=dot(light,n);
  float pearl=pow(1.-max(0.,abs(n.z)),2.5);
  float shade=smoothstep(-.69,.97,diffuse);
  vec3 color=mix(vec3(.486,.335,.19),vec3(1.018,.955,.835),shade);
  color+=vec3(.04,.06,.043)*max(0.,-p.y);
  color=mix(color,vec3(.68,.667,.394),.44*smoothstep(.46,1.,-n.y));
  color*=1.-.67*smoothstep(.76,1.,-p.y)*(1.-smoothstep(.08,.48,stress.z));
  color+=pearl*vec3(.246,.263,.230);
  color+=.055*smoothstep(-.67,.86,n.x)*vec3(.35,.72,1.);
  color*=pigment;
  color*=1.-.23*smoothstep(.04,.45,hollow);
  float gild=sin(coord.x*9.+sin(coord.y*17.)+time*.73)*.3+.6;
  vec3 metal=mix(vec3(.59,.285,.045),vec3(1.16,.84,.295),clamp(shade*.87+gild*.31+grain*.28,0.,1.));
  color=mix(color,metal,clamp(gold+ink*.68,0.,1.));
  float nh=max(0.,dot(n,normalize(eye+light)));
  color+=vec3(1.,.97,.88)*(.056*pow(nh,18.)+.137*pow(nh,145.)+.16*pow(nh,530.));
  color+=vec3(1.,.88,.45)*pow(1.-abs(n.z),3.)*max(0.,diffuse+.07)*.55;
  color+=grain*.038+grain*.11*gold;
  if(inside)color=mix(vec3(.55,.34,.19),vec3(.99,.82,.55),shade)+.04*grain;
  float age=stress.z;
  float chipped=material.z*(1.-smoothstep(.08,.26,age));
  float rim=1.-smoothstep(0.,.15,seam);
  color=mix(color,vec3(.51,.28,.088),rim*chipped*.77);
  if(material.y>.5){
    color=mix(vec3(1.,.85,.57),vec3(.37,.20,.08),smoothstep(.0,.71,material.x));
    color*=.71+.37*material.w;
  }
  color+=vec3(1.,.60,.20)*rim*chipped*(.26+.75*stress.x)*smoothstep(.4,.96,material.w);
  pixel=vec4(color,1.);
}`;
