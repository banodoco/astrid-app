import {T,V,tick,TAU,step,mix,cos,sin} from './kit.js'

// A closed run through the channel on the left side of the bridge.
// The spine follows travelled distance. A turning tail therefore follows
// the head's track rather than sweeping through the inside of a bend.
const knots=[
 [-1.643,3.403],[-1.558,3.155],[-1.339,3.122],[-1.231,3.327],
 [-1.163,3.584],[-.904,3.708],[-.596,3.782],[-.322,3.867],
 [-.182,3.986],[-.384,4.068],[-.724,3.997],[-1.089,3.919],
 [-1.438,3.821],[-1.604,3.646]
]
const run=new T.CatmullRomCurve3(knots.map(([x,z])=>V(x,0,z)),true)
run.arcLengthDivisions=900
const circumference=run.getLength(),samples=512
const table=run.getSpacedPoints(samples)
const stations=9,halfWidth=[.005,.124,.158,.15,.115,.078,.037,.069,.122]
export const spine=Array.from({length:2*stations},()=>new T.Vector4())
export const swimmer=[new T.Vector4(),new T.Vector4()]
const forwards=V(),point=V()
let alarm=-8,panic=0,origin=0,clock=0

export function disturbKoi(x,y,z,when,strength){
 if(Math.abs(y-.32)>.01||strength<.55||when<alarm+.53)return
 let nearest=Infinity,lead=0
 for(let i=0;i<2;i++){
  const p=spine[i*stations+2]
  const d=Math.hypot(p.x-x,p.y-z)
  if(d<nearest){nearest=d;lead=i}
 }
 if(nearest>.96)return
 alarm=when
 panic=.49+.51*step(.966,.092,nearest)
 origin=lead
}
export function swim(t,dt=0){
 const elapsed=t-alarm
 // Each fish answers the splash with a short burst and a slower ascent.
 // Share the advance so several taps cannot make them run into each other.
 const surge=panic*step(0,.119,elapsed)*step(1.41,.175,elapsed)
 clock=(clock+dt*surge*.617)%circumference
 const at=.206*t+.058*sin(1.257*t)+clock
 for(let i=0;i<2;i++){
  const length=i?.263:.316
  const age=elapsed-(origin===i?0:.101)
  const dive=panic*step(0,.239,age)*step(2.31,.396,age)
  const depth=(i?.079:.065)+.009*sin(t*1.91+i)+.043*dive
  const dist=at+(i?.351:.57)*circumference+.067*cos(1.61*t+i*2.91)
  const beat=9.24*t+TAU*15*clock/circumference+i*2.716+.63*sin(1.84*t+i)
  swimmer[i].set(length,depth,dive,sin(beat))
  for(let j=0;j<stations;j++){
   const u=j/(stations-1)
   let f=(dist-length*u)/circumference
   f=(f-Math.floor(f))*samples
   const n=Math.floor(f)
   point.lerpVectors(table[n],table[n+1],f-n)
   forwards.subVectors(table[(n+2)%samples],table[(n+samples-1)%samples]).normalize()
   const swing=length*(.018+.139*u*u)*sin(beat-4.48*u)*(.891+.34*surge)
   spine[i*stations+j].set(point.x-swing*forwards.z,point.z+swing*forwards.x,length*halfWidth[j],u)
  }
 }
}
tick.push(swim)

// Trace the refracted ray down to each spine. Local coordinates along the
// nearest segment keep eyes, spots and fins attached even in tight turns.
export const koiGLSL=`
 uniform vec4 spine[18],swimmer[2];
 float koiEdge(float field,float aa){
  return 1.-smoothstep(-aa,aa,field);
 }
 vec3 swimUnder(vec3 pool,vec3 viewRay,vec3 waterNormal,vec2 surface,float band){
  vec3 ray=refract(-viewRay,waterNormal,.752);
  float pixel=clamp(.48*length(fwidth(surface)),.0012,.024);
  for(int fish=0;fish<2;fish++){
   vec4 pose=swimmer[fish];
   float len=pose.x;
   vec2 at=surface+ray.xz*pose.y/max(.51,-ray.y);
   int base=fish*9;
   vec2 offset=at-spine[base+4].xy;
   if(dot(offset,offset)>.095)continue;
   float best=100.;
   float s=0.,w=0.,side=0.;
   vec2 tangent=vec2(0.);
   for(int j=0;j<8;j++){
    vec4 a=spine[base+j],b=spine[base+j+1];
    vec2 d=b.xy-a.xy;
    float h=clamp(dot(at-a.xy,d)/max(.00001,dot(d,d)),0.,1.);
    vec4 p=mix(a,b,h);
    vec2 local=at-p.xy;
    float q=dot(local,local);
    if(q<best){
     best=q;s=p.w;w=p.z;
     tangent=normalize(d);
     side=dot(local,vec2(-tangent.y,tangent.x));
    }
   }
   float radius=sqrt(best);
   float bend=abs(side)/max(.003,w);
   float body=koiEdge(radius-w,pixel);
   // Fork in the caudal fin and a pair of swept translucent side fins.
   body*=1.-smoothstep(.874,1.,s)*(1.-smoothstep(.11,.73,bend));
   vec2 fin=vec2(s-.381-.035*pose.w,abs(side)/len-.145);
   fin.x-=.94*fin.y;
   float fins=koiEdge(length(fin*vec2(.85,1.04))-.083,pixel/len);
   float shadow=exp(-.72*best/(w*w+.00048));
   pool*=1.-.22*shadow;
   if(body+fins<.002)continue;
   float red=cos(s*24.2+1.6*sin(side*46.+.4)+float(fish)*4.);
   float mark=smoothstep(-.37,.04,red+.63*cos(62.*side-6.*s));
   vec3 pearl=vec3(.96,.91,.697);
   vec3 gold=fish==0?vec3(1.48,.15,.037):vec3(1.56,.655,.067);
   vec3 skin=mix(fish==0?pearl:vec3(.17,.157,.165),gold,mark);
   skin=mix(skin,gold,smoothstep(.65,.77,s));
   float eye=length(vec2((s-.143)*.81,abs(side)/len-.086));
   skin=mix(skin,vec3(.035,.026,.019),koiEdge(eye-.025,pixel*.46/len));
   float crest=1.-smoothstep(.03,1.,bend);
   float scale=.53+.46*crest+.29*band;
   skin=skin*scale+pearl*.154*crest*crest;
   float strength=mix(.911,.414,pose.z)*(1.-.27*smoothstep(.69,.93,s));
   pool=mix(pool,gold,.38*fins*strength);
   pool=mix(pool,skin,strength*body);
  }
  return pool;
 }
`
