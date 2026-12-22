import {step} from './kit.js'

export const skyEvents={shoot:false,start:-100}
export const ageOfStar=t=>t-skyEvents.start
export function illumination(t){
 const age=ageOfStar(t)
 return step(.08,.75,age)*step(2.4,1.08,age)
}

// Linear light, premultiplied alpha. Draw only into the unoccupied sky
// before compositing over the existing daylight and night gradients.
export const meteorShader=`
uniform float meteorTime;
float kernel(float q){return exp(-q*q);}
vec4 shootingStar(vec2 uv){
 float t=meteorTime;
 if(t<0.||t>2.65)return vec4(0.);
 float u=t/2.65;
 float intensity=smoothstep(.0,.18,u)*(1.-smoothstep(.77,1.,u));
 vec2 p=vec2(uv.x,1.-uv.y)*res;
 float horizon=clamp(92./res.y,.096,.176);
 vec2 origin=vec2(.035,horizon)*res;
 vec2 path=vec2(.857,.139)*res;
 vec2 head=origin+path*(.91*u+.09*u*u);
 vec2 tangent=normalize(path);
 vec2 q=p-head;
 float size=clamp(min(res.x,res.y)/850.,.73,2.3);
 float behind=-dot(q,tangent)/size;
 float radius=dot(q,vec2(-tangent.y,tangent.x))/size;
 float extent=min(338.,.35*length(path)/size)*smoothstep(-.01,.36,u);
 if(abs(radius)>45.||behind< -42.||behind>extent+47.)return vec4(0.);
 float s=clamp(behind/max(1.,extent),0.,1.);
 float wake=(1.-s)*(1.-s)*smoothstep(-.8,1.,behind);
 float core=kernel(radius/(1.48-.75*s))*wake;
 float haze=kernel(radius/(5.+s*5.))*wake;
 float glint=length(q)/size;
 vec2 a=abs(q/size);
 float ray=kernel(a.x/(.8+.045*a.y))*kernel(a.y/10.)+kernel(a.y/.9)*kernel(a.x/8.);
 float spark=kernel(glint/3.1)+.33*ray;
 float shine=.48*kernel(glint/9.)+.138*kernel(glint/22.);
 float sparks=0.;
 for(int j=0;j<9;j++){
  float fi=float(j);
  float life=fract(1.49*t+fi*.724);
  float dx=extent*life*(.32+.055*fi);
  float dz=sin(67.*fi+.21)*life*(9.+1.84*fi);
  vec2 dust=vec2(behind-dx,radius-dz);
  float r=1.05+.65*sin(fi*7.);
  sparks+=kernel(length(dust)/r)*smoothstep(.0,.14,life)*(1.-life);
 }
 vec3 amber=vec3(1.,.59,.22);
 vec3 hot=vec3(1.,.95,.71);
 float warm=shine+.28*haze;
 float cool=core+spark+sparks*.86;
 float alpha=clamp(intensity*(warm+cool),0.,1.);
 vec3 c=(amber*warm+cool*hot)/max(warm+cool,.0001);
 return vec4(linearToOutputTexel(vec4(c,1.)).rgb*alpha,alpha);
}`
