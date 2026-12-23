import { meshStride } from "./surface.js";
import { mix, smooth } from "./math.js";
const { min, max, abs, pow, sin, sqrt } = Math;
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 N;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 info;
uniform vec2 size;
uniform vec3 anchor;
out vec3 pos;
out vec3 norm;
out vec2 st;
out vec4 attr;
void main(){
 pos=position;norm=N;st=uv;attr=info;
 vec2 c=vec2(anchor.x,size.y-anchor.y);
 gl_Position=vec4((c+anchor.z*pos.xy)/size*2.-1.,-.22*pos.z,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 pos;
in vec3 norm;
in vec2 st;
in vec4 attr;
uniform float time;
out vec4 pixel;
float hash(vec2 p){ vec3 v=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z); }
float band(float x,float w){ float aa=max(.0006,fwidth(x)*.8);return 1.-smoothstep(w-aa,w+aa,abs(x)); }
float flakes(vec2 p,float scale,float cutoff){
 vec2 q=p*scale;
 float rnd=hash(floor(q));
 return step(cutoff,rnd)*(.3+.7*rnd)*(1.-smoothstep(.018,.18,length(fract(q)-.5)+.045*hash(floor(q*13.))));
}
float curl(vec2 p){
 float a=atan(p.y,p.x)+3.14159;
 float r=length(p);
 return max(band(r-.065-.021*a,.009),band(r+.067-.021*a,.008)*smoothstep(3.,5.,a));
}
void main(){
 vec3 n=normalize(norm+vec3(.0,.0,.000001));
 if(n.z<0.) n=-n;
 vec3 l=normalize(vec3(-.54,.78,.63));
 vec3 v=vec3(0,0,1);
 float diffuse=dot(l,n);
 float shade=smoothstep(-.84,.96,diffuse);
 float fres=pow(clamp(1.-abs(n.z),0.,1.),2.);
 float nh=max(0.,dot(n,normalize(l+v)));
 float sky=pow(max(0.,dot(n,normalize(vec3(.32,.43,.88)))),48.);
 float sp=pow(nh,28.),sharp=pow(nh,262.);
 float u=st.x,t=st.y;
 float k=attr.x,seed=attr.y,a=attr.z,b=attr.w;
 float edge=min(u,1.-u);
 vec2 uv=st+seed*3.;
 vec3 cream=vec3(1.,.944,.77);
 vec3 color=cream;
 float foil=0.,ao=1.,spec=.85;
 float dust=flakes(uv,11.,.942)+flakes(uv,24.,.963)+flakes(uv,64.,.974)*.85;
 if(k<.5){
   // Scalloped celadon body, a gilt lip and fine chasing on each flute.
   float rib=pow(max(0.,sin(3.14159*u)),.52);
   vec3 jade=mix(vec3(.359,.668,.373),vec3(.714,.852,.487),.54*rib+.43*t);
   color=mix(vec3(.255,.498,.212),jade,smoothstep(-.28,.65,t));
   ao=(.80+.20*rib)*(.95+.05*sin(49.*u))*mix(1.,.73,smoothstep(.77,.95,t));
   vec2 d=vec2((u-.5)*.7,(t-.45)*1.12);
   float motif=curl(d)*smoothstep(.18,.34,t)*(1.-smoothstep(.62,.83,t));
   float sprig=band((u-.5)*.72-.104*sin((t-.22)*6.),.008)*smoothstep(.08,.22,t)*(1.-smoothstep(.27,.42,t));
   foil=max(max(motif,sprig)*.77,band(t-.948,.016));
   foil=max(foil,(.32+.65*a)*band(edge-.013,.012)*smoothstep(0.,.22,t));
   color+=.048*pow(sin(3.14159*u),2.);
   color*=1.-a*.34*band(edge,.028);
 }else if(k<1.5){
   // Each well is a depression with a glassy pool beneath the wax pearl.
   float rim=smoothstep(.852,.97,t);
   color=mix(vec3(.471,.694,.416),vec3(.671,.821,.452),rim);
   color=mix(color,vec3(.293,.552,.231),1.-smoothstep(.27,.36,a));
   ao=(.62+.38*smoothstep(.266,.34,a))*(.87+.13*smoothstep(0.,.65,t));
   foil=max(band(a-.336,.008)*.75,band(t-.989,.009));
   vec2 d=vec2((u-.5)*1.98,(t-.828)*1.4);
   foil=max(foil,.78*curl(d)*smoothstep(.345,.38,a)*smoothstep(.60,.76,t));
   float wet=b*(1.-smoothstep(.226,.257,a));
   vec3 turquoise=mix(vec3(.012,.315,.31),vec3(.32,.948,.791),.4+.33*shade+.19*sin(23.*a-1.8*time+seed));
   color=mix(color,turquoise+vec3(.21,.26,.24)*band(a-.19,.009),wet);
   ao=mix(ao,.95,wet);
   spec=.34+wet*1.35;
   dust*=.48;
 }else if(k<2.5){
   color=mix(vec3(.827,.552,.216),vec3(.994,.878,.652),smoothstep(.08,.66,t));
   ao=.67+.33*smoothstep(.04,.52,t);
   foil=band(t-.13,.021)*.88;
   dust*=.19;
   spec=.82;
   float crack=band(edge,.015)*smoothstep(.36,.92,a);
   color=mix(color,vec3(.5,.26,.062),crack);
 }else if(k<4.5){
   float ridge=sin(3.14159*u);
   float blush=clamp(smoothstep(.43,.996,t)+.117*(1.-ridge)+.13*(seed-.48),0.,1.);
   color=mix(vec3(1.083,.964,.832),vec3(1.044,.384,.492),pow(blush,1.18));
   if(k>3.5)color=mix(vec3(.589,.738,.174),vec3(.863,.957,.488),t);
   float vein=sin((u+.035*sin(t*4.+seed))*137.+3.*sin(23.*u+t*6.));
   float fiber=pow(.5+.5*vein,8.);
   color+=vec3(.13,.189,.124)*fiber*ridge*smoothstep(.23,.46,t)*(.23+.55*t);
   color+=vec3(.045,.02,.008)*sin(u*44.)*sin(3.14159*t);
   ao=(.789+.211*smoothstep(.05,.58,t))*(.872+.128*ridge);
   ao*=1.-.088*smoothstep(.74,.99,u)*sin(t*3.14159);
   ao*=1.-.15*a;
   float rim=min(edge*(.65+.35*sin(3.14159*t)),(1.-t)*1.15);
   foil=band(rim-.008,.008)*.99;
   vec2 p=vec2((abs(u-.50)-.172),(t-.44)*1.32);
   float ornament=curl(p)*smoothstep(.18,.3,t)*(1.-smoothstep(.52,.64,t));
   foil=max(foil,.56*ornament);
   foil=max(foil,.49*band(abs(u-.5)-.018,.0025)*smoothstep(.27,.56,t)*(1.-smoothstep(.66,.93,t)));
   float cut=.52+.21*sin(6.*u+seed*6.)+.022*sin(43.*u)+.007*sin(117.*u);
   float line=band(t-cut,.008)*smoothstep(.12,.92,b)*smoothstep(.22,.46,t);
   color=mix(color,vec3(.71,.236,.192),line);
   foil=max(foil,band(t-cut+.011,.004)*line+.35*line);
   dust*=.95;
 }else if(k<5.5){
   color=mix(vec3(1.,.43,.025),vec3(1.,.88,.36),t);
   foil=.65;dust=0.;
 }else{
   color=mix(vec3(.02,.423,.41),vec3(.65,1.,.88),.32+.42*shade+.24*fres);
   spec=1.52;dust=0.;
 }
 float grain=hash(floor((uv+pos.xy*.026)*460.))-.5;
 float sheen=.107*sp+.45*sharp+.085*sky+.067*pow(nh,8.);
 vec3 horizon=mix(vec3(.637,.482,.323),vec3(.54,.575,.38),smoothstep(.4,1.,-n.y));
 vec3 lit=color*mix(horizon,vec3(1.125,1.097,1.038),shade)*ao;
 lit+=vec3(.19,.18,.089)*fres+.058*vec3(.5,.7,.6)*max(0.,n.x);
 lit+=vec3(1.,.964,.813)*spec*sheen;
 lit+=.024*grain;
 if(k>2.5&&k<3.5){
   lit+=vec3(.166,.098,.09)*(1.-shade)*smoothstep(.18,.52,t);
   vec2 loc=vec2(u-.37-.16*seed,t-.58+.21*seed)*vec2(1.,1.52);
   float len=length(loc),sz=.022+.025*seed;
   float mask=1.-smoothstep(sz-.004,sz+.005,len);
   vec2 ball=loc/sz;
   float gleam=exp(-dot(ball-vec2(-.33,.42),ball-vec2(-.33,.42))*12.);
   lit=mix(lit,lit*(.78+.32*(1.-smoothstep(-.63,.34,ball.y)))+vec3(.1,.065,.058)+.55*gleam,mask);
 }
 if(k<2.5)lit=lit*.937+vec3(.002,.009,.013);
 vec3 gold=mix(vec3(.58,.268,.029),vec3(1.28,1.016,.484),.4*shade+.36+.19*sin(dot(pos,vec3(18.,9.,6.))+time*.92)+.07*grain);
 gold+=vec3(1.,.93,.6)*(.46*sp+.66*sharp+.22*sky);
 gold+=.09*sin(pos.y*86.+pos.x*71.);
 pixel=vec4(mix(lit,gold,clamp(max(foil,dust),0.,1.)),1.);
}`;

export function waxRenderer(gl, program) {
  const layer = program(vertex, fragment);
  let previous;
  function clear() {
    if (!previous) return;
    for (const m of previous.meshes) {
      if (m.vao) {
        gl.deleteBuffer(m.buffer);
        gl.deleteBuffer(m.ibo);
        gl.deleteVertexArray(m.vao);
        m.vao = null;
      }
    }
  }
  function mesh(m) {
    if (!m.visible) return;
    if (!m.vao) {
      m.vao = gl.createVertexArray();
      gl.bindVertexArray(m.vao);
      m.buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, m.v.byteLength, gl.DYNAMIC_DRAW);
      for (const [i, n, k] of [
        [0, 3, 0],
        [1, 3, 3],
        [2, 2, 6],
        [3, 4, 8],
      ]) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, gl.FLOAT, false, meshStride * 4, k * 4);
      }
      m.ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    }
    gl.bindVertexArray(m.vao);
    if (m.dirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.v);
      m.dirty = false;
    }
    gl.drawElements(gl.TRIANGLES, m.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  return function draw(f, common) {
    if (previous !== f.model) {
      clear();
      previous = f.model;
    }
    if (f.age > 1.96 && (f.shape !== "lotus" || f.release >= 0.99)) return;
    common(layer, f);
    for (const m of f.model.meshes) mesh(m);
  };
}
