import {studio,watchChannel} from './listening.js'
import {G,V,T,box,cone,ball,rod,ring,ivory,ink,wood,grain,bark,brass,step,sin,cos,mix,tick,light} from './kit.js'
import {stoneBlock} from './approach.js'
import {catchLight} from './studio-glass.js'
import {daylight} from './flow.js'

// The front right bevel follows the seat frame rather than cutting through
// a seated knee. The closest key is still on solid wood on either side.
export function writingDesk(room){
 const deck=G(room)
 deck.name='writing-desk'
 const lip=x=>Math.min(.302,.215-1.362*x)
 const pitch=1.461/8
 for(let i=0;i<8;i++){
  const x=-1.036+i*pitch,left=x+.002,right=x+pitch-.002
  const plank=G(deck)
  plank.position.set(x+.5*pitch,.609,-.082)
  const ring=(y,trim)=>{
   const a=left+trim,b=right-trim
   return [[b,-.459+trim],[a,-.459+trim],[a,lip(a)-trim],[b,lip(b)-trim]]
    .map(([u,v])=>[u-plank.position.x,y,v-plank.position.z])
  }
  const m=stoneBlock(plank,[wood,grain,0xbe7743,0xa56232][(i*3+3)%4],
   ring(-.082,0),ring(-.004,0),ring(0,.004))
  m.userData.board=i+1
  m.name='desk-plank'
 }
 for(let [x,z] of [[-.974,-.342],[-.974,.189],[.294,-.352]]){
  box(deck,wood,x,.284,z,.082,.487,.09)
  box(deck,bark,x,.082,z,.087,.081,.092)
  box(deck,grain,x,.476,z,.106,.094,.113)
 }
 box(deck,bark,-.314,.471,-.373,1.331,.112,.063)
 box(deck,wood,-.537,.489,.262,.927,.077,.059)
 box(deck,brass,-.537,.502,.293,.927,.011,.004)
}

// One of eight strokes starts when a paw meets a key. Use elapsed scene
// time for all three tracks so a pause also holds the line on the screen.
const delay=.486,interval=.342
let now=0,begin=-40
export function ageOfDrawing(t){return t-begin}
// Pseudo-random healthy intervals (22-48s, first crash ~24-28s) + exact 5.0s RTX 3090 comedy event:
// local u in [0, 9.0) healthy, 9.0-11.2s steam/sputter, 11.2-12.2s OOM crash + exasperated stare down-left,
// 12.2-13.5s lean left + double left-paw whack on top of PC tower, 13.5-14.0s revived!
function gpuHealthy(k){
 let h=Math.imul(k+1,0x9e3779b1)^0x85ebca6b
 h=Math.imul(h^(h>>>15),0x2c1b3c6d)
 h=Math.imul(h^(h>>>12),0x297a2d39)
 const r=((h^(h>>>15))>>>0)/4294967296
 return k===0?24+4*r:22+26*r
}
function gpuInterval(t){
 if(!Number.isFinite(t))t=0
 if(t<0){
  let k=-1,end=0
  for(;;k--){
   const h=gpuHealthy(k),dur=h+5,start=end-dur
   if(t>=start){
    const local=t-start
    return {u:local<h?9*(local/h):9+(local-h),cycle:k,remaining:h-local}
   }
   end=start
  }
 }
 let k=0,start=0
 for(;;k++){
  const h=gpuHealthy(k),dur=h+5
  if(t<start+dur){
   const local=t-start
   return {u:local<h?9*(local/h):9+(local-h),cycle:k,remaining:h-local}
  }
  start+=dur
 }
}
export function gpuState(t){
 const {u,cycle,remaining}=gpuInterval(t)
 const steam=step(9.0,9.8,u)*(1-step(13.35,13.95,u))
 const rattle=step(9.0,9.5,u)*(1-step(12.2,12.5,u))*(u<11.2?1:.45)
 const crashed=step(11.15,11.30,u)*(1-step(13.28,13.52,u))
 const stare=step(11.15,11.55,u)*(1-step(13.50,13.90,u))
 // Lift left paw high before swinging left & during return so it arcs cleanly over keyboard.
 const reach=step(12.08,12.38,u)*(1-step(13.42,13.76,u))
 const hit1=Math.exp(-Math.pow((u-12.62)/.055,2))
 const hit2=Math.exp(-Math.pow((u-13.18)/.055,2))
 const whack=Math.min(1,hit1+hit2)
 const w1=step(11.90,12.14,u)*(1-step(12.44,12.59,u))
 const w2=step(12.68,12.96,u)*(1-step(13.02,13.15,u))
 const retLift=step(13.26,13.44,u)*(1-step(13.74,13.94,u))
 const lift=Math.min(1,w1+w2+retLift)
 const green=u<9.0?1:step(13.40,13.60,u)
 const redBlink=(1-green)*(.5+.5*sin(u*(u<11.2?18:28)))
 return {u,cycle,remaining,steam,rattle,crashed,whack,green,stare,reach,lift,redBlink}
}
export function typePose(t,j){
 const age=ageOfDrawing(t),gs=gpuState(t)
 const pause=Math.max(gs.stare,gs.reach,studio.open)
 const working=step(0,.22,age)*step(3.739,3.266,age)*(1-pause)
 const phase=(age-delay)/interval
 const current=(j>0?0:1)
 const idx=Math.max(0,Math.min(3,Math.round((phase-current)/2)))*2+current
 const offset=Math.abs(phase-idx)
 const near=step(.824,.026,offset)
 const idle=.5+.5*sin(7.93*t+j*1.57+.334*sin(t*1.8))
 const closeness=mix(mix(idle,near,working),.25+.75*(j>0?studio.press:0),pause)
 const down=step(.798,.994,closeness)
 const gap=.0173*step(.823,.037,closeness)
 return {key:.003*(1-down),gap,down,working}
}
export function artistLook(head,t,phase){
 const u=ageOfDrawing(t),gs=gpuState(t)
 const typing=step(.021,.493,u)*step(3.253,2.671,u)*(1-gs.stare)
 const watch=step(2.797,3.41,u)*step(5.734,4.683,u)*(1-gs.stare)
 const baseY=.048*sin(t*1.133+phase)-.027+.044*typing*sin(u*9.186)
 const baseX=.061+.037*sin(1.43*t+phase)+.17*typing-.067*watch
 const baseZ=-.087*watch
 const lookY=mix(.58,.74,gs.reach)+.04*sin(t*4.5)
 const lookX=mix(.58,.44,gs.reach)+.10*gs.whack-.07*gs.lift
 const lookZ=mix(-.06,-.08,gs.reach)+.05*gs.whack
 head.rotation.y=mix(baseY,lookY,gs.stare)+.108*studio.sway
 head.rotation.x=mix(baseX,lookX,gs.stare)+studio.nod
 head.rotation.z=mix(baseZ,lookZ,gs.stare)-.12*studio.sway
}

function monitorCase(p){
 const frame=G(p,-.341,1.043,-.273)
 frame.name='studio-monitor'
 box(frame,ink,0,-.339,-.021,.084,.167,.097)
 box(frame,0xd09c6f,0,-.419,.008,.296,.03,.197)
 box(frame,ivory,0,0,0,.926,.651,.074)
 box(frame,0x572d24,0,.006,.036,.88,.591,.019)
 for(let j of [-1,1])rod(frame,0xffe5b4,[j*.452,-.301,.014],[j*.452,.307,.014],.015)
 for(let i=0;i<3;i++)ball(frame,i===0?0x639c78:grain,.323+.038*i,-.308,.038,.009)
 return frame
}
export function starScreen(p){
 const panel=monitorCase(p),clock={value:0},amount={value:8},inkOn={value:1},burst={value:0},gpuCrash={value:0}
 const material=new T.ShaderMaterial({
  uniforms:{clock,daylight,amount,inkOn,burst,gpuCrash},
  vertexShader:`
   varying vec2 st;
   void main(){
    st=(uv-.5)*vec2(1.479,1.);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
 fragmentShader:`
  varying vec2 st;
 uniform float clock,amount,inkOn,burst,daylight,gpuCrash;
  float roundBox(vec2 p,vec2 b,float r){
   vec2 q=abs(p)-b+r;
   return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
  }
  float fillAA(float d,float aa){return 1.-smoothstep(-aa,aa,d);}
  float strokeAA(float d,float w,float aa){return 1.-smoothstep(w-aa,w+aa,abs(d));}
  vec2 bezierEval(vec2 p0,vec2 p1,vec2 p2,vec2 p3,float t){
   float u=1.-t;
   return u*u*u*p0+3.*u*u*t*p1+3.*u*t*t*p2+t*t*t*p3;
  }
  // Returns vec2(minDist, closestT) along a cubic bezier curve.
  vec2 bezierDist(vec2 p,vec2 p0,vec2 p1,vec2 p2,vec2 p3){
   float bestD=10.,bestT=0.;
   vec2 prev=p0;
   const int N=14;
   for(int i=1;i<=N;i++){
    float t=float(i)/float(N);
    vec2 cur=bezierEval(p0,p1,p2,p3,t);
    vec2 ba=cur-prev,pa=p-prev;
    float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
    float d=length(pa-ba*h);
    if(d<bestD){bestD=d;bestT=(float(i-1)+h)/float(N);}
    prev=cur;
   }
   return vec2(bestD,bestT);
  }
  float hash21(vec2 p){
   p=fract(p*vec2(123.34,456.21));
   p+=dot(p,p+45.32);
   return fract(p.x*p.y);
  }
  float star4(vec2 p,float r,float aa){
   vec2 q=abs(p);
   float d=(q.x+q.y)+sqrt(q.x*q.y)*2.1;
   return fillAA(d-r,aa*1.2);
  }
  // Soft traveling data pulse along a noodle arc parameter t in [0,1].
  float wirePulse(float arcT,float head,float width){
   float d=arcT-head;
   float tail=exp(-max(0.,-d)*width*1.4)*step(d,0.02);
   float tip=exp(-d*d*width*width*3.2);
   return clamp(tip+.55*tail,0.,1.);
  }
  void drawCard(inout vec3 col,vec2 p,vec2 c,vec2 hs,float hdrH,vec3 hdrCol,float lit,float aa,float dayMix){
   float r=.022;
   float sd=roundBox(p-c,hs,r);
   float inside=fillAA(sd,aa);
  // Subtle drop shadow behind each card (down-right)
  float sh=fillAA(roundBox(p-c-vec2(.008,-.010),hs,r),aa*4.5);
  col*=1.-.38*sh;
  // Card body (#1e2230 linear-compensated, slightly lifted in daylight)
  vec3 body=mix(vec3(.011,.0135,.025),vec3(.020,.023,.036),dayMix);
  float hdrCut=c.y+hs.y-hdrH;
  float inHdr=smoothstep(hdrCut-aa,hdrCut+aa,p.y);
  vec3 hdrBg=mix(hdrCol*.24,hdrCol*.34,dayMix)+hdrCol*.16*lit;
  float cap=smoothstep(c.y+hs.y-.012-aa,c.y+hs.y-.012+aa,p.y);
  vec3 face=mix(body,hdrBg,inHdr);
   face=mix(face,hdrCol*(.72+.36*lit),cap*.92);
   // Tiny subtle title pill inside header
   vec2 titleC=vec2(c.x-hs.x+.062,c.y+hs.y-hdrH*.54);
   float titleLen=min(hs.x*.62,.058);
   float titleBar=fillAA(roundBox(p-vec2(c.x-hs.x+.024+titleLen*.5,titleC.y),vec2(titleLen*.5,.0085),.005),aa);
   face=mix(face,mix(vec3(.78,.72,.64),vec3(1.15,.98,.82),lit),titleBar*inHdr*.86);
   // Header divider rule
   float divLine=strokeAA(p.y-hdrCut,.0018,aa)*step(abs(p.x-c.x),hs.x-.004);
   face=mix(face,hdrCol*.42,divLine*.65);
   col=mix(col,face,inside);
   // Border + warm active rim glow
   vec3 rimCol=mix(vec3(.024,.029,.052),hdrCol*(.78+.48*lit),clamp(.22+.78*lit,0.,1.));
   float rim=strokeAA(sd,.0042,aa);
   col=mix(col,rimCol,rim);
   float halo=exp(-max(sd,0.)*34.)*lit;
   col+=hdrCol*halo*(.34+.26*(1.-dayMix));
 }
 void drawPort(inout vec3 col,vec2 p,vec2 pos,vec3 c,float lit,float aa){
  float d=length(p-pos);
  float ring=fillAA(d-.0165,aa);
  float core=fillAA(d-.0105,aa);
  col=mix(col,vec3(.012,.014,.024),ring);
  col=mix(col,c*(.68+.62*lit),core);
  }
  void drawNoodle(inout vec3 col,vec2 p,vec2 p0,vec2 p1,vec2 p2,vec2 p3,vec3 c,float pulseHead,float pulseStr,float aa){
   vec2 bd=bezierDist(p,p0,p1,p2,p3);
   float w=.0072;
   float wire=fillAA(bd.x-w,aa);
   float glow=exp(-bd.x*bd.x*2200.);
   float pul=wirePulse(bd.y,pulseHead,7.5)*pulseStr;
   col=mix(col,c*.48,wire*.88);
   col+=c*(.16*glow+.95*pul*(wire*.75+glow*.85));
   col+=vec3(1.15,.88,.52)*pul*exp(-bd.x*bd.x*5800.)*.75;
  }
 float smin(float a,float b,float k){
  float h=clamp(.5+.5*(b-a)/k,0.,1.);
  return mix(b,a,h)-k*h*(1.-h);
 }
 float sdEllipse(vec2 p,vec2 r){
  float k0=length(p/r);
  float k1=length(p/(r*r));
  return k0*(k0-1.)/max(k1,1e-6);
 }
 float sdSeg(vec2 p,vec2 a,vec2 b){
  vec2 pa=p-a,ba=b-a;
  float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
  return length(pa-ba*h);
 }
float sdTri(vec2 p,vec2 p0,vec2 p1,vec2 p2){
 vec2 e0=p1-p0,e1=p2-p1,e2=p0-p2;
 vec2 v0=p-p0,v1=p-p1,v2=p-p2;
 vec2 pq0=v0-e0*clamp(dot(v0,e0)/max(dot(e0,e0),1e-6),0.,1.);
 vec2 pq1=v1-e1*clamp(dot(v1,e1)/max(dot(e1,e1),1e-6),0.,1.);
 vec2 pq2=v2-e2*clamp(dot(v2,e2)/max(dot(e2,e2),1e-6),0.,1.);
 float s=sign(e0.x*e2.y-e0.y*e2.x);
 vec2 d=min(min(
  vec2(dot(pq0,pq0),s*(v0.x*e0.y-v0.y*e0.x)),
  vec2(dot(pq1,pq1),s*(v1.x*e1.y-v1.y*e1.x))),
  vec2(dot(pq2,pq2),s*(v2.x*e2.y-v2.y*e2.x)));
 return -sqrt(max(d.x,0.))*sign(d.y);
}
vec2 rot2(vec2 p,float a){
 float c=cos(a),s=sin(a);
 return vec2(p.x*c-p.y*s,p.x*s+p.y*c);
}
float sdCapSeg(vec2 p,vec2 a,vec2 b,float ra,float rb){
 vec2 pa=p-a,ba=b-a;
 float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
 return length(pa-ba*h)-mix(ra,rb,h);
}
float sdHeart(vec2 p){
 p.x=abs(p.x);
 if(p.y+p.x>1.)return sqrt(max(dot(p-vec2(.25,.75),p-vec2(.25,.75)),0.))-.35355339;
 vec2 q1=p-vec2(0.,1.);
 vec2 q2=p-.5*max(p.x+p.y,0.);
 return sqrt(max(min(dot(q1,q1),dot(q2,q2)),0.))*sign(p.x-p.y);
}
void drawWhiskers(inout vec3 col,vec2 hp,vec3 wc,float side,float pAA){
 vec2 wp=vec2(hp.x*side,hp.y);
 float w1=sdSeg(wp,vec2(.09,.01),vec2(.35,.07))-.007;
 float w2=sdSeg(wp,vec2(.10,-.02),vec2(.37,-.02))-.007;
 float w3=sdSeg(wp,vec2(.08,-.05),vec2(.33,-.11))-.007;
 col=mix(col,wc,fillAA(min(min(w1,w2),w3),pAA*.9)*.78);
}

// --- Subject 0: Red-Carpet Velvet Gown Mink ---
vec3 genRedCarpetMink(vec2 q,float pAA,float gHash,float gHash2,float clock,float denoise){
 // Starry midnight velvet stage backdrop
 float bgT=clamp((q.y+1.)*.5,0.,1.);
 vec3 nightBot=vec3(.024,.014,.068);
 vec3 nightTop=mix(vec3(.010,.008,.044),vec3(.018,.010,.062),gHash);
 vec3 pic=mix(nightBot,nightTop,bgT);
 // Warm golden backstage spotlight aura behind the mink
 vec2 auraC=vec2(-.02,.08);
 float auraD=length((q-auraC)*vec2(.86,1.));
 pic+=vec3(.66,.20,.26)*(.34*exp(-auraD*auraD*2.1));
 pic+=vec3(1.0,.52,.18)*(.22*exp(-auraD*auraD*4.2));
 // Twinkling tiny stars on the midnight backdrop
 vec2 stG=floor((q+vec2(2.,2.))*9.5);
 vec2 stF=fract((q+vec2(2.,2.))*9.5)-.5;
 float stH=hash21(stG+vec2(gHash*3.1,gHash2*5.7));
 float stTw=.55+.45*sin(clock*(2.4+stH*3.0)+stH*9.2);
 vec2 stOff=vec2(hash21(stG+1.7)-.5,hash21(stG+4.3)-.5)*.55;
 float stDot=fillAA(length(stF-stOff)-.062,pAA*5.5)*step(.78,stH)*step(-.45,q.y)*stTw;
 pic+=vec3(1.22,1.02,.58)*stDot;
 // Lush red carpet sweeping forward across lower stage
 float carpetY=-.62-.10*q.x*q.x;
 float dCarpet=q.y-carpetY;
 vec3 cCarp=mix(vec3(.42,.010,.028),vec3(.80,.022,.058),clamp((q.y+1.)/(.40),0.,1.));
 cCarp+=vec3(.18,.02,.01)*exp(-q.x*q.x*2.4)*smoothstep(-.98,-.62,q.y);
 pic=mix(pic,cCarp,fillAA(dCarpet,pAA*1.2));
 float goldTrim=strokeAA(dCarpet,.018,pAA*1.2);
 pic=mix(pic,vec3(1.12,.68,.12),goldTrim*(1.-smoothstep(.60,.95,abs(q.x))));
 // Dramatic drawn midnight-violet velvet curtains framing left & right
 float curEdgeL=-.72+.16*smoothstep(-.15,.98,q.y)+.05*sin(q.y*5.2);
 float curEdgeR=.74-.16*smoothstep(-.15,.98,q.y)-.05*sin(q.y*5.2+.8);
 float dCurL=q.x-curEdgeL;
 float dCurR=curEdgeR-q.x;
 float pleatL=.5+.5*sin((q.x+.95)*24.-q.y*2.4);
 float pleatR=.5+.5*sin((q.x-.95)*24.+q.y*2.4);
 vec3 curColL=mix(vec3(.024,.008,.062),vec3(.14,.024,.18),pleatL*.72+.28*smoothstep(-.98,-.65,q.x));
 vec3 curColR=mix(vec3(.024,.008,.062),vec3(.14,.024,.18),pleatR*.72+.28*(1.-smoothstep(.65,.98,q.x)));
 // Warm gold curtain rim edge
 curColL=mix(curColL,vec3(.92,.50,.14),exp(-max(-dCurL,0.)*24.)*.52);
 curColR=mix(curColR,vec3(.92,.50,.14),exp(-max(-dCurR,0.)*24.)*.52);
 pic=mix(pic,curColL,fillAA(dCurL,pAA*1.2));
 pic=mix(pic,curColR,fillAA(dCurR,pAA*1.2));
 // Gold curtain tie-back tassels
 float tieL=strokeAA(sdSeg(q,vec2(-1.08,-.12),vec2(-.70,-.24)),.020,pAA);
 float tieR=strokeAA(sdSeg(q,vec2(1.08,-.12),vec2(.72,-.24)),.020,pAA);
 pic=mix(pic,vec3(1.06,.66,.12),max(tieL,tieR));
 // Iconic Astrid orange mink palette (#F26B21 + cream #ffedca)
 vec3 mOrange=vec3(.96,.150,.015);
 vec3 mHi=vec3(1.12,.380,.055);
 vec3 mSh=vec3(.50,.048,.006);
 vec3 mCream=vec3(1.0,.865,.600);
 vec3 mCreamSh=vec3(.84,.62,.38);
 vec3 mDark=vec3(.026,.014,.012);
 vec3 mTailTip=vec3(.048,.018,.012);
 vec3 inkRim=vec3(.036,.012,.010);
 // Gentle diva sway once settled
 float sway=.025*sin(clock*1.8)*smoothstep(.45,1.,denoise);
 vec2 mp=rot2(q-vec2(0.,-.04),sway*.5);
 // 1. Fluffy dark-tipped tail curling gracefully out left from behind gown!
 float dTail1=sdCapSeg(mp,vec2(-.18,-.58),vec2(-.48,-.44),.086,.078);
 float dTail2=sdCapSeg(mp,vec2(-.48,-.44),vec2(-.62,-.18),.078,.066);
 float dTail3=sdCapSeg(mp,vec2(-.62,-.18),vec2(-.58,.10),.066,.052);
 float dTail4=sdCapSeg(mp,vec2(-.58,.10),vec2(-.44,.22),.052,.038);
 float dTail=smin(smin(dTail1,dTail2,.09),smin(dTail3,dTail4,.09),.09);
 float tailTipMask=smoothstep(-.10,.20,mp.y+.10*sin(mp.x*3.));
 vec3 tailCol=mix(mix(mSh,mOrange,smoothstep(-.62,-.20,mp.x)),mTailTip,tailTipMask);
 pic=mix(pic,inkRim,.72*fillAA(dTail-.018,pAA*1.2));
 pic=mix(pic,tailCol,fillAA(dTail,pAA));
 // 2. Back feather boa loop behind shoulder
 float dBoaBack=10.;
 for(int i=0;i<6;i++){
  float u=float(i)/5.;
  vec2 bc=vec2(mix(-.48,.46,u),mix(.16,.02,u)+.08*sin(u*3.14159));
  dBoaBack=smin(dBoaBack,length(mp-bc)-(.105+.018*sin(float(i)*2.3)),.045);
 }
 pic=mix(pic,vec3(.56,.22,.28),.38*fillAA(dBoaBack-.016,pAA*1.4));
 pic=mix(pic,mix(vec3(.96,.66,.72),vec3(1.06,.94,.90),smoothstep(-.02,.28,mp.y)),fillAA(dBoaBack,pAA));
 // 3. Sassy orange mink silhouette: slender waist, popped left hip, kicking right leg!
 float dLegL=sdCapSeg(mp,vec2(-.12,-.52),vec2(-.08,-.86),.082,.054);
 float dLegR=sdCapSeg(mp,vec2(.16,-.44),vec2(.38,-.74),.078,.048);
 float dFootR=sdEllipse(mp-vec2(.43,-.76),vec2(.068,.034));
 float dArmR=sdCapSeg(mp,vec2(.18,.12),vec2(.34,-.18),.058,.044);
 float dArmL=sdCapSeg(mp,vec2(-.18,.12),vec2(-.34,-.08),.062,.048);
 float dForeL=sdCapSeg(mp,vec2(-.34,-.08),vec2(-.22,-.26),.048,.042);
 float dSkin=smin(min(dLegL,smin(dLegR,dFootR,.03)),min(dArmR,smin(dArmL,dForeL,.04)),.05);
 // Long curved neck rising into shoulders
 float dNeck=sdCapSeg(mp,vec2(.02,.04),vec2(-.03,.38),.125,.098);
 float dShoulders=sdEllipse(mp-vec2(0.,.10),vec2(.22,.11));
 float dBodyOrange=smin(dSkin,smin(dNeck,dShoulders,.08),.06);
 pic=mix(pic,inkRim,.60*fillAA(dBodyOrange-.016,pAA));
 vec3 bCol=mix(mSh,mOrange,.38+.62*smoothstep(-.4,.35,mp.x*.4+mp.y*.6));
 pic=mix(pic,bCol,fillAA(dBodyOrange,pAA));
 // Continuous cream throat & chest patch visible above gown!
 float dChest=smin(sdCapSeg(mp,vec2(-.05,.32),vec2(.04,.02),.072,.092),sdEllipse(mp-vec2(.03,.08),vec2(.095,.12)),.06);
 float chestMask=fillAA(dChest,pAA*1.1)*fillAA(dBodyOrange,pAA);
 pic=mix(pic,mix(mCreamSh,mCream,smoothstep(.02,.32,mp.y)),chestMask);
 // 4. Sleek crimson velvet slit evening gown (#c81e3a)
 float dBust=sdEllipse(mp-vec2(.01,-.02),vec2(.21,.15));
 float dWaist=sdCapSeg(mp,vec2(.00,-.04),vec2(-.08,-.32),.165,.185);
 float dHip=sdEllipse(mp-vec2(-.10,-.38),vec2(.24,.20));
 float dSkirtL=sdCapSeg(mp,vec2(-.14,-.38),vec2(-.28,-.86),.19,.24);
 float dSkirtBack=sdCapSeg(mp,vec2(.02,-.38),vec2(.08,-.86),.17,.22);
 float dGown=smin(smin(dBust,dWaist,.07),smin(dHip,smin(dSkirtL,dSkirtBack,.08),.08),.07);
 // Cheeky clean right-side slit opening smoothly along the front thigh!
 float dSlitCut=sdTri(mp,vec2(.04,-.34),vec2(.34,-.92),vec2(.00,-.94));
 dGown=max(dGown,-dSlitCut);
 vec3 gBase=vec3(.72,.014,.044);  // #c81e3a velvet crimson
 vec3 gHi=vec3(1.16,.085,.15);
 vec3 gDeep=vec3(.18,.003,.012);
 float gFold=.5+.5*sin((mp.x+.08)*20.+mp.y*6.);
 vec3 gCol=mix(gDeep,gBase,.44+.56*smoothstep(-.28,.22,mp.x+.08*gFold));
 float gSheen=exp(-((mp.x+.08-mp.y*.22)*(mp.x+.08-mp.y*.22))*36.)*smoothstep(-.82,-.05,mp.y);
 gCol=mix(gCol,gHi,.66*gSheen+.16*gFold*smoothstep(-.82,.04,mp.y));
 // Re-draw kicking orange right leg cleanly emerging through the slit behind the gown lip!
 float dKickLeg=sdCapSeg(mp,vec2(.05,-.40),vec2(.36,-.75),.074,.046);
 float dKickFoot=sdEllipse(mp-vec2(.42,-.77),vec2(.066,.030));
 float dKick=smin(dKickLeg,dKickFoot,.03);
 vec3 legCol=mix(mSh,mOrange,.45+.55*smoothstep(.08,.36,mp.x));
 pic=mix(pic,inkRim,.70*fillAA(dKick-.014,pAA));
 pic=mix(pic,legCol,fillAA(dKick,pAA));
 // Tiny red stiletto high-heel pump on her kicking foot!
 float dHeel=sdTri(mp,vec2(.34,-.77),vec2(.50,-.79),vec2(.41,-.73))-.010;
 float dStil=sdSeg(mp,vec2(.35,-.78),vec2(.34,-.86))-.010;
 pic=mix(pic,vec3(.96,.02,.08),fillAA(min(dHeel,dStil),pAA*.9));
 // Draw crimson slit gown cleanly on top with subtle gold piping along the curved slit edge!
 float gMask=fillAA(dGown,pAA);
 pic=mix(pic,inkRim,.70*fillAA(dGown-.016,pAA));
 pic=mix(pic,gCol,gMask);
 float slitEdge=strokeAA(sdSeg(mp,vec2(.04,-.34),vec2(.00,-.94)),.011,pAA)*gMask;
 pic=mix(pic,vec3(1.12,.72,.16),slitEdge*.80);
 // Sweetheart gold neckline glint
 float neckTrim=strokeAA(sdEllipse(mp-vec2(.00,.11),vec2(.19,.08)),.010,pAA)*step(-.01,mp.y+.02)*gMask;
 pic=mix(pic,vec3(1.12,.76,.22),neckTrim*.78);
 // 5. Fluffy ivory & blush-pink feather boa sweeping gracefully around shoulders & billowing right!
 float dBoa=10.;
 for(int i=0;i<9;i++){
  float u=float(i)/8.;
  vec2 bp=vec2(mix(-.38,.54,u),mix(.06,-.26,u)+.12*sin(u*3.4)+.02*sin(clock*2.+u*6.));
  float br=.086+.014*sin(float(i)*2.7);
  dBoa=smin(dBoa,length(mp-bp)-br,.048);
 }
 pic=mix(pic,vec3(.50,.10,.22),.36*fillAA(dBoa-.016,pAA*1.4));
 float boaFluff=.5+.5*sin(mp.x*26.+mp.y*19.);
 vec3 boaCol=mix(vec3(.98,.54,.68),vec3(1.12,.96,.92),.36+.64*smoothstep(-.28,.08,mp.y+.06*boaFluff));
 pic=mix(pic,boaCol,fillAA(dBoa,pAA));
 // 6. Sassy over-the-shoulder orange Astrid mink head (glancing back LEFT!)
 vec2 hp=rot2(mp-vec2(-.05,.46),-.14+sway);
 float dEarL=sdEllipse(hp-vec2(-.02,.20),vec2(.082,.098));
 float dEarR=sdEllipse(hp-vec2(.16,.16),vec2(.078,.092));
 float dSkull=sdEllipse(hp-vec2(.02,.03),vec2(.22,.16));
 float dMuz=sdCapSeg(hp,vec2(-.06,.02),vec2(-.30,-.02),.102,.068);
 float dChin=sdCapSeg(hp,vec2(-.05,-.05),vec2(-.25,-.06),.072,.048);
 float dHead=smin(smin(dSkull,min(dEarL,dEarR),.04),smin(dMuz,dChin,.05),.07);
 pic=mix(pic,inkRim,.68*fillAA(dHead-.015,pAA));
 vec3 hCol=mix(mSh,mOrange,.38+.62*smoothstep(-.18,.18,hp.y*.8-hp.x*.3));
 hCol=mix(hCol,mHi,.42*exp(-((hp.y-.14)*(hp.y-.14))*55.)*smoothstep(-.26,.16,hp.x));
 pic=mix(pic,hCol,fillAA(dHead,pAA));
 // Soft peach inner ears
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(-.02,.19),vec2(.044,.056)),pAA)*.8);
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(.16,.15),vec2(.040,.050)),pAA)*.8);
 // Continuous cream muzzle underside
 float dMuzCr=smin(sdCapSeg(hp,vec2(-.02,-.06),vec2(-.25,-.06),.062,.042),sdEllipse(hp-vec2(.00,-.10),vec2(.09,.06)),.04);
 pic=mix(pic,mCream,fillAA(dMuzCr,pAA*1.1)*fillAA(dHead,pAA));
 // Half-lidded bedroom-glam eye + swoopy eyelash + raised brow!
 vec2 eP=hp-vec2(-.08,.045);
 float dEye=sdEllipse(eP,vec2(.054,.048));
 pic=mix(pic,mDark,fillAA(dEye,pAA*.8));
 pic=mix(pic,mOrange,fillAA(dEye,pAA*.8)*step(.018,eP.y+.25*eP.x));
 pic=mix(pic,vec3(1.30,1.26,1.18),fillAA(length(eP-vec2(-.016,.004))-.015,pAA*.65));
 float lash=strokeAA(eP.y-(.018-.28*eP.x-3.2*eP.x*eP.x),.011,pAA*.8)*step(-.072,eP.x)*step(eP.x,.058);
 pic=mix(pic,mDark,lash);
 float brow=strokeAA(eP.y-(.092-1.8*eP.x*eP.x),.009,pAA*.8)*step(-.062,eP.x)*step(eP.x,.052);
 pic=mix(pic,mDark,brow);
 // Cheek blush + cheeky crimson smirk!
 float blush=exp(-dot(hp-vec2(-.12,-.03),hp-vec2(-.12,-.03))*62.);
 pic=mix(pic,vec3(1.0,.24,.28),.44*blush*fillAA(dHead,pAA));
 float smirk=strokeAA(hp.y-(-.055+.48*(hp.x+.18)*(hp.x+.18)),.009,pAA*.8)*step(-.24,hp.x)*step(hp.x,-.10);
 pic=mix(pic,vec3(.78,.04,.12),smirk);
 // Glossy dark button nose + delicate whiskers
 vec2 nP=hp-vec2(-.32,-.01);
 pic=mix(pic,mDark,fillAA(sdEllipse(nP,vec2(.046,.034)),pAA*.8));
 pic=mix(pic,vec3(1.24,1.18,1.08),fillAA(length(nP-vec2(-.014,.012))-.012,pAA*.65));
 drawWhiskers(pic,hp-vec2(-.14,-.02),vec3(.48,.18,.08),-1.,pAA);
 // Tiny sparkling gold tiara glint perched near ear!
 pic=mix(pic,vec3(1.28,.96,.24),fillAA(sdTri(hp,vec2(-.06,.24),vec2(.02,.33),vec2(.09,.24)),pAA*.8));
 pic=mix(pic,vec3(1.38,1.26,.88),star4(hp-vec2(.02,.34),.065*(.8+.2*sin(clock*4.2)),pAA));
 // 7. Bright twinkling gold paparazzi camera star flashes!
 float f1=.78+.22*sin(clock*5.4+gHash*6.2);
 float f2=.76+.24*sin(clock*4.2+2.1+gHash2*5.0);
 float f3=.80+.20*sin(clock*6.1+4.0);
 float f4=.72+.28*sin(clock*3.6+1.2);
 vec2 p1=vec2(-.58,.58),p2=vec2(.60,.48),p3=vec2(-.64,-.18),p4=vec2(.68,-.14);
 pic+=vec3(1.22,.82,.28)*(.52*exp(-dot(q-p1,q-p1)*14.)*f1+.46*exp(-dot(q-p2,q-p2)*14.)*f2);
 pic=mix(pic,vec3(1.36,1.14,.62),star4(q-p1,.21*f1,pAA));
 pic=mix(pic,vec3(1.36,1.22,.78),star4(q-p2,.18*f2,pAA));
 pic=mix(pic,vec3(1.28,.92,.36),star4(q-p3,.13*f3,pAA));
 pic=mix(pic,vec3(1.28,.98,.42),star4(q-p4,.14*f4,pAA));
 pic=mix(pic,vec3(1.32,1.12,.68),star4(q-vec2(.32,.72),.10*f3,pAA));
 return pic;
}

// --- Subject 1: "Draw Me Like One of Your French Minks" ---
vec3 genFrenchMink(vec2 q,float pAA,float gHash,float gHash2,float clock,float denoise){
 // Cozy candlelit Parisian boudoir backdrop
 float flick=.88+.12*sin(clock*7.4+.8*sin(clock*13.1));
 vec2 candlePos=vec2(.78,.04);
 float cDist=length(q-candlePos);
 vec3 wallDark=vec3(.048,.012,.034);
 vec3 wallWarm=vec3(.22,.052,.042);
 vec3 pic=mix(wallDark,wallWarm,clamp(exp(-cDist*cDist*.75)*flick,0.,1.));
 // Subtle vintage boudoir vertical damask stripes
 float stripe=.5+.5*sin(q.x*16.);
 pic+=vec3(.032,.010,.018)*stripe*step(-.42,q.y);
 // Dark warm mahogany floor
 float dFloor=q.y+.56;
 pic=mix(pic,mix(vec3(.062,.020,.014),vec3(.18,.062,.024),exp(-dot(q-vec2(.70,-.56),q-vec2(.70,-.56))*1.8)),fillAA(dFloor,pAA*1.2));
 // Lush warm amber radial candlelight glow!
 pic+=vec3(1.18,.52,.10)*(.68*exp(-cDist*cDist*1.4)*flick);
 pic+=vec3(1.28,.78,.28)*(.38*exp(-cDist*cDist*6.5)*flick);
 // Palette: plush burgundy velvet couch + gleaming gold trim + Astrid mink orange
 vec3 vBase=vec3(.30,.016,.050); // #7a1c34 boosted
 vec3 vHi=vec3(.62,.058,.125);
 vec3 vDeep=vec3(.09,.004,.018);
 vec3 gold=vec3(1.06,.64,.10);
 vec3 goldHi=vec3(1.28,.96,.38);
 vec3 mOrange=vec3(.96,.150,.015);
 vec3 mHi=vec3(1.12,.380,.055);
 vec3 mSh=vec3(.50,.048,.006);
 vec3 mCream=vec3(1.0,.865,.600);
 vec3 mCreamSh=vec3(.84,.62,.38);
 vec3 mDark=vec3(.026,.014,.012);
 vec3 mTailTip=vec3(.048,.018,.012);
 vec3 inkRim=vec3(.034,.010,.012);
 // 1. Side-table candlestick glowing on right!
 float dStand=roundBox(q-vec2(.78,-.60),vec2(.16,.24),.02);
 pic=mix(pic,vec3(.10,.032,.018),fillAA(dStand,pAA));
 pic=mix(pic,gold*.72,strokeAA(dStand,.010,pAA));
 float dHolder=smin(sdCapSeg(q,vec2(.78,-.36),vec2(.78,-.19),.062,.024),sdEllipse(q-vec2(.78,-.20),vec2(.068,.020)),.02);
 pic=mix(pic,mix(gold*.6,goldHi,smoothstep(.72,.84,q.x)),fillAA(dHolder,pAA));
 float dWax=roundBox(q-vec2(.78,-.11),vec2(.032,.092),.010);
 pic=mix(pic,vec3(1.02,.88,.66),fillAA(dWax,pAA));
 vec2 flP=q-vec2(.78,.04);
 flP.x+=.012*sin(clock*8.2)*smoothstep(.4,1.,denoise);
 float dFlame=sdEllipse(vec2(flP.x,flP.y*(1.+.45*step(0.,flP.y))),vec2(.028,.062));
 pic=mix(pic,vec3(1.38,.78,.14),fillAA(dFlame,pAA));
 pic=mix(pic,vec3(1.50,1.32,.86),fillAA(sdEllipse(flP+vec2(0.,.012),vec2(.014,.030)),pAA));
 // 2. Ornate burgundy velvet fainting couch (#7a1c34) + gold trim & cabriole legs
 float dLegCL=sdCapSeg(q,vec2(-.72,-.54),vec2(-.76,-.76),.036,.024);
 float dLegCR=sdCapSeg(q,vec2(.52,-.54),vec2(.56,-.76),.036,.024);
 pic=mix(pic,gold,fillAA(min(dLegCL,dLegCR),pAA));
 // Curved chaise backrest rising dramatically on the left
 float dBack=smin(sdEllipse(q-vec2(-.58,-.02),vec2(.32,.36)),sdCapSeg(q,vec2(-.50,.06),vec2(.18,-.18),.24,.16),.10);
 float dSeat=roundBox(q-vec2(-.12,-.36),vec2(.76,.18),.14);
 float dArmL=sdEllipse(q-vec2(-.76,-.24),vec2(.14,.20));
 float dArmR=sdEllipse(q-vec2(.54,-.30),vec2(.11,.13));
 float dCouch=smin(smin(dBack,dSeat,.08),min(dArmL,dArmR),.08);
 // Gold carved outer piping frame behind burgundy cushion
 pic=mix(pic,inkRim,.60*fillAA(dCouch-.036,pAA));
 pic=mix(pic,mix(gold*.7,goldHi,smoothstep(-.8,.6,q.x)*flick),fillAA(dCouch-.022,pAA));
 // Tufted plush velvet shading
 vec2 tuft=fract((q+vec2(1.,1.))*4.2)-.5;
 float tuftDimple=exp(-dot(tuft,tuft)*18.);
 vec3 vc=mix(vDeep,vBase,.38+.62*smoothstep(-.54,.24,q.y));
 vc=mix(vc,vHi,.52*exp(-((q.y+.06-0.14*q.x)*(q.y+.06-0.14*q.x))*24.)*flick);
 vc*=1.-.32*tuftDimple*smoothstep(-.34,.18,q.y);
 pic=mix(pic,vc,fillAA(dCouch,pAA));
 // Plump rolled burgundy bolster pillow with gold tassel button under her elbow
 float dBol=sdEllipse(q-vec2(-.60,-.18),vec2(.18,.13));
 pic=mix(pic,mix(vBase,vHi,.55*smoothstep(-.28,-.06,q.y)),fillAA(dBol,pAA));
 pic=mix(pic,goldHi,fillAA(length(q-vec2(-.60,-.18))-.026,pAA));
 // 3. Melodramatic lounging orange Astrid mink!
 float bob=.018*sin(clock*1.9)*smoothstep(.45,1.,denoise);
 // Long curved dark-tipped tail draping gracefully over the front of the couch!
 float dTail1=sdCapSeg(q,vec2(.28,-.26),vec2(.44,-.44),.078,.070);
 float dTail2=sdCapSeg(q,vec2(.44,-.44),vec2(.40,-.68),.070,.058);
 float dTail3=sdCapSeg(q,vec2(.40,-.68),vec2(.18,-.80),.058,.044);
 float dTail=smin(smin(dTail1,dTail2,.09),dTail3,.09);
 float tTip=1.-smoothstep(-.80,-.50,q.y);
 pic=mix(pic,inkRim,.72*fillAA(dTail-.015,pAA));
 pic=mix(pic,mix(mix(mSh,mOrange,smoothstep(-.74,-.30,q.y)),mTailTip,tTip),fillAA(dTail,pAA));
 // Playful bent hind leg kicked up in the air + stretched leg
 float dLegBack=sdCapSeg(q,vec2(.26,-.20),vec2(.46,.04),.076,.050);
 float dFootBack=sdEllipse(q-vec2(.51,.07),vec2(.060,.032));
 float dLegFlat=sdCapSeg(q,vec2(.32,-.28),vec2(.56,-.28),.072,.044);
 float dLegs=smin(smin(dLegBack,dFootBack,.035),dLegFlat,.06);
 // Sweeping sinuous horizontal lounging body!
 float dChest=sdCapSeg(q,vec2(-.42,.10+bob),vec2(-.12,-.16),.135,.155);
 float dTorso=sdCapSeg(q,vec2(-.12,-.16),vec2(.32,-.24),.165,.185);
 float dHip=sdEllipse(q-vec2(.30,-.22),vec2(.20,.16));
 // Elbow-prop front arm resting on bolster
 float dPropArm=sdCapSeg(q,vec2(-.38,.00+bob),vec2(-.50,-.16),.058,.048);
 float dPropPaw=sdEllipse(q-vec2(-.44,-.14),vec2(.062,.038));
 // Graceful other arm reaching across chest to hold the single red rose!
 float dRoseArm=sdCapSeg(q,vec2(-.16,-.06+bob),vec2(.12,-.08+bob),.058,.044);
 float dRosePaw=sdEllipse(q-vec2(.14,-.06+bob),vec2(.054,.042));
 float dMinkBody=smin(smin(dChest,dTorso,.10),smin(dHip,dLegs,.06),.08);
 dMinkBody=smin(dMinkBody,min(smin(dPropArm,dPropPaw,.03),smin(dRoseArm,dRosePaw,.03)),.04);
 pic=mix(pic,inkRim,.65*fillAA(dMinkBody-.016,pAA));
 float mLit=smoothstep(-.34,.22,q.y+.24*q.x);
 vec3 bCol=mix(mSh,mOrange,.36+.64*mLit);
 bCol=mix(bCol,mHi,.42*smoothstep(-.22,.18,q.y)*flick);
 pic=mix(pic,bCol,fillAA(dMinkBody,pAA));
 // Continuous glowing cream throat & belly patch along the lounging underside!
 float dPatch1=sdCapSeg(q,vec2(-.34,.14+bob),vec2(-.08,-.16),.068,.105);
 float dPatch2=sdCapSeg(q,vec2(-.08,-.16),vec2(.24,-.26),.115,.110);
 float dPatch=smin(dPatch1,dPatch2,.09);
 pic=mix(pic,mix(mCreamSh,mCream,smoothstep(-.30,.08,q.y)),fillAA(dPatch,pAA*1.1)*fillAA(dMinkBody,pAA));
 // 4. Head propped cheekily on left, WINKING at viewer!
 vec2 hp=rot2(q-vec2(-.34,.26+bob),.10+.02*sin(clock*1.5));
 float dEarL=sdEllipse(hp-vec2(-.17,.18),vec2(.084,.100));
 float dEarR=sdEllipse(hp-vec2(.02,.21),vec2(.082,.098));
 float dSkull=sdEllipse(hp-vec2(-.04,.02),vec2(.22,.165));
 float dMuz=sdCapSeg(hp,vec2(.04,.02),vec2(.30,-.02),.105,.070);
 float dChin=sdCapSeg(hp,vec2(.04,-.06),vec2(.24,-.06),.072,.048);
 float dHead=smin(smin(dSkull,min(dEarL,dEarR),.04),smin(dMuz,dChin,.05),.07);
 pic=mix(pic,inkRim,.68*fillAA(dHead-.015,pAA));
 vec3 hCol=mix(mSh,mOrange,.40+.60*smoothstep(-.16,.20,hp.y*.7+hp.x*.3));
 hCol=mix(hCol,mHi,.48*smoothstep(-.08,.24,hp.x)*flick);
 pic=mix(pic,hCol,fillAA(dHead,pAA));
 // Soft peach inner ears
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(-.17,.17),vec2(.044,.054)),pAA)*.8);
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(.02,.20),vec2(.042,.052)),pAA)*.8);
 // Continuous cream muzzle underside
 pic=mix(pic,mCream,fillAA(sdCapSeg(hp,vec2(.02,-.06),vec2(.24,-.06),.064,.044),pAA*1.1)*fillAA(dHead,pAA));
 // Right eye: wide sparkling glam eye! Left eye: cheeky curved WINK!
 vec2 eR=hp-vec2(.08,.04);
 pic=mix(pic,mDark,fillAA(sdEllipse(eR,vec2(.048,.056)),pAA*.8));
 pic=mix(pic,vec3(1.32,1.26,1.18),fillAA(length(eR-vec2(-.014,.018))-.017,pAA*.65));
 float eRLash=strokeAA(eR.y-(.042-3.2*eR.x*eR.x),.011,pAA*.8)*step(-.054,eR.x)*step(eR.x,.058);
 pic=mix(pic,mDark,eRLash);
 // Cheeky wink arc!
 vec2 eL=hp-vec2(-.09,.035);
 float wink=strokeAA(eL.y-(.006-3.8*eL.x*eL.x),.013,pAA*.8)*step(-.056,eL.x)*step(eL.x,.056);
 pic=mix(pic,mDark,wink);
 // Rosy blush + playful smirk + glossy dark button nose + whiskers
 float blush=exp(-dot(hp-vec2(.08,-.04),hp-vec2(.08,-.04))*58.);
 pic=mix(pic,vec3(1.0,.24,.28),.44*blush*fillAA(dHead,pAA));
 float smirk=strokeAA(hp.y-(-.055+.50*(hp.x-.18)*(hp.x-.18)),.009,pAA*.8)*step(.10,hp.x)*step(hp.x,.25);
 pic=mix(pic,mDark,smirk);
 vec2 nP=hp-vec2(.32,-.01);
 pic=mix(pic,mDark,fillAA(sdEllipse(nP,vec2(.046,.034)),pAA*.8));
 pic=mix(pic,vec3(1.26,1.18,1.08),fillAA(length(nP-vec2(-.012,.012))-.012,pAA*.65));
 drawWhiskers(pic,hp-vec2(.14,-.02),vec3(.48,.18,.08),1.,pAA);
 // 5. Iconic single long-stemmed RED ROSE held right in her front paw!
 float dStem=sdSeg(q,vec2(.04,-.18+bob),vec2(.28,.16+bob))-.012;
 float dLeaf1=sdEllipse(rot2(q-vec2(.13,-.02+bob),.65),vec2(.054,.024));
 float dLeaf2=sdEllipse(rot2(q-vec2(.21,.01+bob),-.55),vec2(.048,.022));
 pic=mix(pic,vec3(.07,.38,.09),fillAA(min(dStem,min(dLeaf1,dLeaf2)),pAA));
 vec2 rC=vec2(.30,.19+bob);
 float dRose=smin(sdEllipse(rC-q,vec2(.092,.080)),sdEllipse(rot2(q-rC-vec2(-.042,.022),.42),vec2(.060,.046)),.022);
 dRose=smin(dRose,sdEllipse(rot2(q-rC-vec2(.042,.022),-.42),vec2(.060,.046)),.022);
 pic=mix(pic,vec3(.28,.006,.016),.65*fillAA(dRose-.012,pAA));
 pic=mix(pic,mix(vec3(.68,.010,.036),vec3(1.18,.08,.18),smoothstep(-.06,.08,q.y-rC.y)),fillAA(dRose,pAA));
 // Layered rose petal swirl center
 vec2 rLoc=q-rC;
 float rRad=length(rLoc);
 float swirl=strokeAA(rRad-.042,.008,pAA)*step(-.02,rLoc.y+.3*rLoc.x);
 float bud=fillAA(sdEllipse(rLoc-vec2(0.,.005),vec2(.032,.024)),pAA);
 pic=mix(pic,vec3(.36,.004,.014),max(swirl*.85,bud*.72));
 pic=mix(pic,vec3(1.24,.28,.34),fillAA(length(rLoc-vec2(-.014,.014))-.010,pAA));
 // Distinct front paw wrapping neatly around stem
 float dPawn=sdEllipse(q-vec2(.14,-.04+bob),vec2(.048,.036));
 pic=mix(pic,inkRim,.62*fillAA(dPawn-.010,pAA));
 pic=mix(pic,mOrange,fillAA(dPawn,pAA));
 // Floating cheeky little pink heart & golden candle sparkles!
 vec2 hrtP=(q-vec2(-.02,.48+.03*sin(clock*2.2)))/.14+vec2(0.,.5);
 pic=mix(pic,vec3(1.12,.16,.38),fillAA(sdHeart(hrtP),pAA*6.)*.92);
 pic=mix(pic,vec3(1.36,1.18,.68),star4(q-vec2(-.58,.46),.085*(.78+.22*sin(clock*3.6)),pAA));
 pic=mix(pic,vec3(1.34,1.12,.58),star4(q-vec2(.44,.42),.072*(.75+.25*sin(clock*4.4+1.6)),pAA));
 return pic;
}

// --- Subject 2: Retro Sunset Beach Glam Mink ---
vec3 genBeachGlamMink(vec2 q,float pAA,float gHash,float gHash2,float clock,float denoise){
 float hz=-.34;
 // Retro 80s sunset sky gradient
 float skyT=clamp((q.y-hz)/(1.-hz),0.,1.);
 vec3 skyZen=mix(vec3(.14,.025,.28),vec3(.20,.032,.30),gHash);
 vec3 skyMid=vec3(.88,.14,.28);
 vec3 skyHor=vec3(1.14,.48,.10);
 vec3 sky=mix(skyHor,skyMid,smoothstep(0.,.52,skyT));
 sky=mix(sky,skyZen,smoothstep(.48,1.,skyT));
 vec3 pic=sky;
 // GIANT glowing coral-orange retro sunset sun with crisp striped lower bands!
 vec2 sunC=vec2(0.,.02);
 float sunR=.58;
 float sdSun=length(q-sunC)-sunR;
 pic+=vec3(1.18,.44,.08)*(.48*exp(-max(sdSun,0.)*2.8));
 vec3 sunCol=mix(vec3(1.18,.28,.08),vec3(1.36,.92,.26),clamp((q.y-sunC.y+sunR)/(sunR*2.),0.,1.));
 float stripeCut=1.;
 if(q.y<.00&&q.y>hz){
  float band=sin((q.y+.02)*36.);
  stripeCut=smoothstep(-.22-.45*clamp((-q.y)/.34,0.,1.),.08,band);
 }
 pic=mix(pic,sunCol,fillAA(sdSun,pAA*1.4)*stripeCut*step(hz,q.y));
 // Shimmering turquoise-teal retro ocean strip
 if(q.y<hz){
  float oceanD=hz-q.y;
  vec3 ocCol=mix(vec3(.04,.58,.66),vec3(.02,.20,.36),clamp(oceanD/.24,0.,1.));
  float rip=sin(oceanD*110.-clock*3.4)*exp(-q.x*q.x*4.2);
  ocCol+=vec3(1.24,.78,.28)*smoothstep(.15,.75,rip)*.85;
  pic=mix(pic,ocCol,fillAA(q.y-hz,pAA*1.2));
 }
 // Curved golden beach sand dune at bottom
 float duneY=-.52-.10*q.x*q.x+.03*sin(q.x*2.6);
 float dSand=q.y-duneY;
 vec3 sandCol=mix(vec3(.90,.48,.16),vec3(1.12,.72,.30),smoothstep(-.98,-.50,q.y));
 float footSh=exp(-dot((q-vec2(.02,-.68))*vec2(.9,3.8),(q-vec2(.02,-.68))*vec2(.9,3.8))*12.);
 sandCol=mix(sandCol,vec3(.56,.10,.26),.45*footSh);
 pic=mix(pic,sandCol,fillAA(dSand,pAA*1.2));
 // Lush dark tropical silhouetted palm fronds framing both upper corners!
 vec3 palmCol=vec3(.055,.010,.12);
 float pSway=.035*sin(clock*1.4)*smoothstep(.4,1.,denoise);
 float dPalm=10.;
 for(int i=0;i<5;i++){
  float fi=float(i);
  float angL=-.16-fi*.22+pSway;
  vec2 dirL=vec2(cos(angL),sin(angL));
  vec2 tipL=vec2(-1.12,.92)+dirL*(.62+.06*sin(fi*2.1));
  dPalm=min(dPalm,sdCapSeg(q,vec2(-1.12,.92),tipL,.032,.008));
  vec2 pMidL=mix(vec2(-1.12,.92),tipL,.55);
  dPalm=min(dPalm,sdEllipse(rot2(q-pMidL,-angL),vec2(.22,.038+.010*sin(fi))));
  float angR=3.14159+.16+fi*.22-pSway;
  vec2 dirR=vec2(cos(angR),sin(angR));
  vec2 tipR=vec2(1.12,.92)+dirR*(.62+.06*cos(fi*2.1));
  dPalm=min(dPalm,sdCapSeg(q,vec2(1.12,.92),tipR,.032,.008));
  vec2 pMidR=mix(vec2(1.12,.92),tipR,.55);
  dPalm=min(dPalm,sdEllipse(rot2(q-pMidR,-angR),vec2(.22,.038+.010*cos(fi))));
 }
 pic=mix(pic,palmCol,fillAA(dPalm,pAA*1.3));
 // Palette: Astrid orange mink + cream + hot-pink retro swimsuit (#f25596) + white heart shades
 vec3 mOrange=vec3(.96,.150,.015);
 vec3 mHi=vec3(1.16,.440,.068);
 vec3 mSh=vec3(.52,.050,.008);
 vec3 mCream=vec3(1.0,.865,.600);
 vec3 mCreamSh=vec3(.84,.62,.38);
 vec3 mDark=vec3(.026,.014,.012);
 vec3 mTailTip=vec3(.048,.018,.012);
 vec3 inkRim=vec3(.045,.010,.020);
 vec3 suitPink=vec3(.891,.089,.311); // #f25596
 vec3 suitHi=vec3(1.14,.28,.54);
 vec3 suitSh=vec3(.44,.016,.14);
 float sway=.025*sin(clock*2.0)*smoothstep(.45,1.,denoise);
 vec2 mp=rot2(q-vec2(0.,-.04),sway*.35);
 // 1. Fluffy orange-to-dark-tipped tail swishing smoothly left!
 float dT1=sdCapSeg(mp,vec2(-.14,-.28),vec2(-.42,-.24),.086,.078);
 float dT2=sdCapSeg(mp,vec2(-.42,-.24),vec2(-.62,-.02),.078,.066);
 float dT3=sdCapSeg(mp,vec2(-.62,-.02),vec2(-.60,.26),.066,.050);
 float dT4=sdCapSeg(mp,vec2(-.60,.26),vec2(-.50,.38),.050,.038);
 float dTail=smin(smin(dT1,dT2,.10),smin(dT3,dT4,.10),.09);
 float tTip=smoothstep(.04,.32,mp.y);
 pic=mix(pic,inkRim,.72*fillAA(dTail-.018,pAA));
 pic=mix(pic,mix(mix(mSh,mOrange,smoothstep(-.58,-.18,mp.x)),mTailTip,tTip),fillAA(dTail,pAA));
 // 2. Heroic hip-pop full-body Astrid orange mink!
 float dLegL=sdCapSeg(mp,vec2(-.14,-.28),vec2(-.16,-.68),.084,.054);
 float dLegR=sdCapSeg(mp,vec2(.12,-.24),vec2(.28,-.64),.082,.052);
 // Left paw sassily on popped hip!
 float dArmL1=sdCapSeg(mp,vec2(-.14,.16),vec2(-.38,.02),.056,.046);
 float dArmL2=sdCapSeg(mp,vec2(-.38,.02),vec2(-.20,-.16),.046,.040);
 // Right paw raised sassily touching corner of oversized heart shades!
 float dArmR1=sdCapSeg(mp,vec2(.16,.18),vec2(.40,.28),.054,.044);
 float dArmR2=sdCapSeg(mp,vec2(.40,.28),vec2(.30,.50),.044,.038);
 float dTorso=smin(sdCapSeg(mp,vec2(.00,.20),vec2(-.08,-.12),.155,.140),sdEllipse(mp-vec2(-.06,-.16),vec2(.22,.16)),.08);
 float dNeck=sdCapSeg(mp,vec2(.00,.14),vec2(.02,.44),.115,.096);
 float dBody=smin(smin(dTorso,dNeck,.08),min(min(dLegL,dLegR),min(smin(dArmL1,dArmL2,.03),smin(dArmR1,dArmR2,.03))),.045);
 // Golden sunset rim highlight halo behind silhouette!
 pic=mix(pic,vec3(1.26,.74,.20),fillAA(dBody-.028,pAA*1.4)*.55);
 pic=mix(pic,inkRim,.64*fillAA(dBody-.014,pAA));
 vec3 bCol=mix(mSh,mOrange,.40+.60*smoothstep(-.34,.28,mp.y+.3*mp.x));
 bCol=mix(bCol,mHi,.42*exp(-((mp.x-.16)*(mp.x-.16))*14.)*smoothstep(-.62,-.20,mp.y));
 pic=mix(pic,bCol,fillAA(dBody,pAA));
 // Continuous cream throat/belly showing above & around swimsuit neckline
 float dThroat=smin(sdCapSeg(mp,vec2(.02,.38),vec2(.00,.14),.074,.095),sdEllipse(mp-vec2(.00,.16),vec2(.11,.10)),.05);
 pic=mix(pic,mix(mCreamSh,mCream,smoothstep(.10,.36,mp.y)),fillAA(dThroat,pAA)*fillAA(dBody,pAA));
 // 3. Cheeky Hot-Pink Retro One-Piece Swimsuit (#f25596) + crisp white trim!
 float dSuitTop=sdEllipse(mp-vec2(-.01,.06),vec2(.165,.11));
 float dSuitMid=sdCapSeg(mp,vec2(-.02,.04),vec2(-.06,-.20),.145,.175);
 float dSuitBot=sdTri(mp,vec2(-.24,-.18),vec2(.16,-.16),vec2(-.03,-.36))-.032;
 float dSuit=smin(smin(dSuitTop,dSuitMid,.06),dSuitBot,.04);
 // High-cut 80s retro hip cutouts
 dSuit=max(dSuit,-sdEllipse(mp-vec2(-.26,-.34),vec2(.13,.12)));
 dSuit=max(dSuit,-sdEllipse(mp-vec2(.18,-.32),vec2(.13,.12)));
 float sMask=fillAA(dSuit,pAA)*fillAA(dBody+.005,pAA);
 // Halter neck straps
 float strL=strokeAA(sdSeg(mp,vec2(-.09,.12),vec2(-.04,.30)),.016,pAA);
 float strR=strokeAA(sdSeg(mp,vec2(.08,.12),vec2(.05,.30)),.016,pAA);
 pic=mix(pic,suitPink,max(strL,strR));
 vec3 sCol=mix(suitSh,suitPink,.40+.60*smoothstep(-.28,.12,mp.y+.18*mp.x));
 sCol=mix(sCol,suitHi,.50*exp(-((mp.x+.02)*(mp.x+.02))*40.)*step(-.24,mp.y));
 pic=mix(pic,sCol,sMask);
 // Retro crisp white waist sash & trim stripe!
 float dBelt=strokeAA(mp.y-(-.08+.04*mp.x),.020,pAA)*sMask;
 pic=mix(pic,vec3(1.12,1.06,1.04),dBelt*.95);
 // 4. Sleek Astrid mink head framed by giant sun!
 vec2 hp=rot2(mp-vec2(.02,.52),-.08+sway);
 float dEarL=sdEllipse(hp-vec2(-.16,.18),vec2(.084,.100));
 float dEarR=sdEllipse(hp-vec2(.16,.18),vec2(.084,.100));
 float dSkull=sdEllipse(hp-vec2(0.,.02),vec2(.22,.17));
 float dMuz=sdEllipse(hp-vec2(.04,-.06),vec2(.165,.115));
 float dHead=smin(smin(dSkull,min(dEarL,dEarR),.04),dMuz,.06);
 pic=mix(pic,vec3(1.26,.78,.22),fillAA(dHead-.026,pAA*1.4)*.55);
 pic=mix(pic,inkRim,.68*fillAA(dHead-.015,pAA));
 vec3 hCol=mix(mSh,mOrange,.40+.60*smoothstep(-.16,.20,hp.y));
 hCol=mix(hCol,mHi,.45*exp(-((hp.y-.16)*(hp.y-.16))*50.));
 pic=mix(pic,hCol,fillAA(dHead,pAA));
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(-.16,.17),vec2(.044,.054)),pAA)*.8);
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(.16,.17),vec2(.044,.054)),pAA)*.8);
 // Cream muzzle & cheek glow
 pic=mix(pic,mCream,fillAA(sdEllipse(hp-vec2(.04,-.08),vec2(.13,.085)),pAA)*fillAA(dHead,pAA));
 // Cheeky wide smile + glossy dark nose + whiskers!
 float grin=strokeAA(hp.y-(-.105+1.1*(hp.x-.04)*(hp.x-.04)),.010,pAA*.8)*step(-.04,hp.x)*step(hp.x,.12);
 pic=mix(pic,mDark,grin);
 vec2 nP=hp-vec2(.06,-.04);
 pic=mix(pic,mDark,fillAA(sdEllipse(nP,vec2(.048,.034)),pAA*.8));
 pic=mix(pic,vec3(1.28,1.22,1.14),fillAA(length(nP-vec2(-.012,.010))-.012,pAA*.65));
 drawWhiskers(pic,hp-vec2(.04,-.05),vec3(.48,.18,.08),1.,pAA);
 drawWhiskers(pic,hp-vec2(.04,-.05),vec3(.48,.18,.08),-1.,pAA);
 // 5. OVERSIZED white-rimmed HEART SUNGLASSES!
 vec2 gL=(hp-vec2(-.095,.065))/.162+vec2(0.,.5);
 vec2 gR=(hp-vec2(.115,.065))/.162+vec2(0.,.5);
 float dHL=sdHeart(gL);
 float dHR=sdHeart(gR);
 float dFrame=min(dHL,dHR)-.14;
 float dLens=min(dHL,dHR)+.02;
 float dBridge=sdSeg(hp,vec2(-.02,.095),vec2(.04,.095))-.016;
 // Crisp bright white frames
 pic=mix(pic,inkRim,.55*fillAA(min(dFrame-.06,dBridge-.012),pAA*5.));
 pic=mix(pic,vec3(1.18,1.15,1.14),fillAA(min(dFrame,dBridge),pAA*5.5));
 // Deep retro plum-indigo tinted lenses with crisp diagonal sunset glint!
 vec3 lensCol=mix(vec3(.025,.040,.14),vec3(.52,.06,.30),smoothstep(-.02,.16,hp.y));
 float lSheen=step(.03,hp.x+hp.y-.06)*step(hp.x+hp.y-.06,.075);
 float lSheenL=step(.01,hp.x+hp.y+.12)*step(hp.x+hp.y+.12,.048);
 lensCol=mix(lensCol,vec3(1.26,.94,.52),clamp(lSheen+lSheenL,0.,1.)*.78);
 pic=mix(pic,lensCol,fillAA(dLens,pAA*5.5));
 // Sparkling 4-point retro glint right on the corner of her heart sunglasses!
 pic=mix(pic,vec3(1.40,1.26,.82),star4(hp-vec2(.22,.14),.085*(.78+.22*sin(clock*4.2)),pAA));
 pic=mix(pic,vec3(1.36,1.18,.68),star4(q-vec2(-.48,.62),.09*(.8+.2*sin(clock*3.4+2.1)),pAA));
 pic=mix(pic,vec3(1.36,1.12,.58),star4(q-vec2(.52,.58),.075*(.8+.2*sin(clock*3.8+1.1)),pAA));
 return pic;
}

// --- Subject 3: Spotlight Disco / Cabaret Mink ---
vec3 genDiscoMink(vec2 q,float pAA,float gHash,float gHash2,float clock,float denoise){
 // Glitzy midnight velvet stage backdrop
 vec3 pic=mix(vec3(.020,.008,.062),vec3(.052,.012,.098),clamp((q.y+1.)*.5,0.,1.));
 // Glossy dark disco dancefloor below with colorful glowing reflections!
 float floorY=-.56;
 if(q.y<floorY){
  float fy=(floorY-q.y)/.44;
  vec3 flCol=vec3(.032,.010,.072);
  vec2 tUv=vec2(q.x/(0.36+0.64*fy),fy)*4.2;
  vec2 cell=floor(tUv);
  float ch=hash21(cell+vec2(floor(clock*2.2)*0.17,gHash*5.1));
  vec3 tileCol=ch<.33?vec3(.92,.14,.58):(ch<.66?vec3(.12,.82,.96):vec3(1.06,.66,.12));
  vec2 tf=abs(fract(tUv)-.5);
  float tileMask=1.-smoothstep(.40,.48,max(tf.x,tf.y));
  flCol=mix(flCol,tileCol*(.36+.26*(1.-fy)),tileMask*.85);
  pic=mix(pic,flCol,fillAA(q.y-floorY,pAA*1.2));
 }
 // Diagonal animated MAGENTA & CYAN volumetric stage spotlight beams!
 float beamSw=.08*sin(clock*1.5)*smoothstep(.3,1.,denoise);
 vec2 bM=rot2(q-vec2(-.88,1.02),.64+beamSw);
 vec2 bC=rot2(q-vec2(.88,1.02),-.64-beamSw*.9);
 float wM=.06+.32*clamp(-bM.y/2.0,0.,1.);
 float wC=.06+.32*clamp(-bC.y/2.0,0.,1.);
 float beamMag=(1.-smoothstep(wM-.08,wM+.08,abs(bM.x)))*step(bM.y,0.)*smoothstep(-2.3,-.2,bM.y);
 float beamCyn=(1.-smoothstep(wC-.08,wC+.08,abs(bC.x)))*step(bC.y,0.)*smoothstep(-2.3,-.2,bC.y);
 pic+=vec3(1.02,.12,.68)*beamMag*.34;
 pic+=vec3(.10,.86,1.08)*beamCyn*.34;
 // Twinkling silver DISCO BALL suspended at top center!
 vec2 dbC=vec2(0.,.70);
 float dbR=.21;
 pic=mix(pic,vec3(.65,.70,.82),strokeAA(q.x,.009,pAA)*step(dbC.y+dbR-.02,q.y));
 float dbD=length(q-dbC)-dbR;
 pic+=vec3(.88,.92,1.18)*(.42*exp(-max(dbD,0.)*9.));
 if(dbD<.01){
  vec2 nxy=(q-dbC)/dbR;
  float nz=sqrt(max(0.,1.-dot(nxy,nxy)));
  vec2 tileId=floor(vec2((nxy.x+clock*.22)*7.5,nxy.y*7.5));
  float th=hash21(tileId+vec2(3.1,7.3));
  float tw=.35+.65*sin(clock*(3.2+th*4.5)+th*11.);
  vec3 specCol=th<.30?vec3(1.30,.38,.92):(th<.60?vec3(.32,1.18,1.32):vec3(1.34,1.22,.82));
  vec3 baseBall=mix(vec3(.24,.28,.40),vec3(1.12,1.16,1.28),nz*.65+.35*tw);
  vec3 ballCol=mix(baseBall,specCol,smoothstep(.55,.95,tw)*.75);
  pic=mix(pic,ballCol,fillAA(dbD,pAA*.9));
 }
 // Glittering disco ball rays / flares!
 pic=mix(pic,vec3(1.36,1.30,1.18),star4(q-vec2(-.12,.76),.085*(.78+.22*sin(clock*5.1)),pAA));
 pic=mix(pic,vec3(1.22,.56,1.06),star4(q-vec2(.16,.64),.072*(.75+.25*sin(clock*4.6+1.8)),pAA));
 // Confetti dots swirling playfully across stage edges
 for(int i=0;i<6;i++){
  float fi=float(i);
  float side=mod(fi,2.)<.5?-1.:1.;
  vec2 cf=vec2(side*(.56+.18*sin(fi*2.3+clock*.8)),.36-.22*fi+.05*sin(clock*2.2+fi));
  vec3 cc=mod(fi,3.)<.5?vec3(1.22,.84,.16):(mod(fi,3.)<1.5?vec3(1.12,.22,.72):vec3(.20,.96,1.12));
  pic=mix(pic,cc,fillAA(length(q-cf)-.024,pAA));
 }
 // Palette: Astrid orange mink + cream + sparkling gold sequin vest!
 vec3 mOrange=vec3(.96,.150,.015);
 vec3 mHi=vec3(1.14,.400,.060);
 vec3 mSh=vec3(.50,.048,.006);
 vec3 mCream=vec3(1.0,.865,.600);
 vec3 mCreamSh=vec3(.84,.62,.38);
 vec3 mDark=vec3(.026,.014,.012);
 vec3 mTailTip=vec3(.048,.018,.012);
 vec3 inkRim=vec3(.036,.010,.028);
 vec3 goldBase=vec3(.92,.54,.06);
 vec3 goldHi=vec3(1.34,.98,.32);
 vec3 goldSh=vec3(.44,.20,.02);
 // Dynamic jaunty tilted cabaret jazz-hands pose!
 float groove=.06*sin(clock*3.4)*smoothstep(.45,1.,denoise);
 vec2 mp=rot2(q-vec2(0.,-.10),-.12+groove);
 // 1. Wild sweeping gracefully curved dark-tipped tail for jazz-hands energy!
 float dT1=sdCapSeg(mp,vec2(.14,-.24),vec2(.42,-.22),.086,.078);
 float dT2=sdCapSeg(mp,vec2(.42,-.22),vec2(.62,-.02),.078,.064);
 float dT3=sdCapSeg(mp,vec2(.62,-.02),vec2(.64,.22),.064,.048);
 float dT4=sdCapSeg(mp,vec2(.64,.22),vec2(.52,.34),.048,.036);
 float dTail=smin(smin(dT1,dT2,.10),smin(dT3,dT4,.09),.09);
 float tTip=smoothstep(.04,.30,mp.y);
 pic=mix(pic,inkRim,.72*fillAA(dTail-.016,pAA));
 pic=mix(pic,mix(mix(mSh,mOrange,smoothstep(.16,.58,mp.x)),mTailTip,tTip),fillAA(dTail,pAA));
 // 2. Flamboyant outstretched JAZZ HANDS arms + showbiz stepping legs!
 float dLegL=sdCapSeg(mp,vec2(-.12,-.28),vec2(-.22,-.62),.082,.054);
 float dLegR=sdCapSeg(mp,vec2(.12,-.26),vec2(.32,-.56),.080,.052);
 float dArmL=sdCapSeg(mp,vec2(-.14,.08),vec2(-.48,.28),.058,.044);
 float dArmR=sdCapSeg(mp,vec2(.14,.08),vec2(.48,.28),.058,.044);
 // Spread cute jazz-hand fingers on both sides!
 float dHands=10.;
 for(int i=0;i<2;i++){
  float sSide=i==0?-1.:1.;
  vec2 hBase=vec2(sSide*.50,.30);
  dHands=min(dHands,sdEllipse(mp-hBase,vec2(.052,.048)));
  dHands=min(dHands,sdCapSeg(mp,hBase,hBase+vec2(sSide*.08,.09),.018,.012));
  dHands=min(dHands,sdCapSeg(mp,hBase,hBase+vec2(sSide*.02,.12),.018,.012));
  dHands=min(dHands,sdCapSeg(mp,hBase,hBase+vec2(-sSide*.05,.10),.018,.012));
  dHands=min(dHands,sdCapSeg(mp,hBase,hBase+vec2(sSide*.10,.02),.018,.012));
 }
 float dTorso=smin(sdCapSeg(mp,vec2(0.,.14),vec2(0.,-.18),.165,.145),sdEllipse(mp-vec2(0.,-.20),vec2(.19,.14)),.06);
 float dNeck=sdCapSeg(mp,vec2(0.,.12),vec2(0.,.34),.115,.098);
 float dBody=smin(smin(dTorso,dNeck,.08),min(min(dLegL,dLegR),smin(min(dArmL,dArmR),dHands,.025)),.04);
 // Subtle spotlight rim kiss on outer edges of silhouette
 float rimKiss=fillAA(dBody-.020,pAA*1.4)-fillAA(dBody,pAA);
 pic+=mix(vec3(1.08,.20,.78),vec3(.20,.92,1.16),smoothstep(-.4,.4,mp.x))*max(rimKiss,0.)*.48;
 pic=mix(pic,inkRim,.70*fillAA(dBody-.014,pAA));
 vec3 bCol=mix(mSh,mOrange,.38+.62*smoothstep(-.34,.28,mp.y));
 bCol=mix(bCol,mHi,.42*exp(-((mp.y-.16)*(mp.y-.16))*16.));
 pic=mix(pic,bCol,fillAA(dBody,pAA));
 // 3. Continuous cream throat & chest patch inside deep V of vest!
 float dPatch=smin(sdCapSeg(mp,vec2(0.,.32),vec2(0.,-.04),.078,.105),sdEllipse(mp-vec2(0.,.06),vec2(.12,.14)),.06);
 pic=mix(pic,mix(mCreamSh,mCream,smoothstep(-.06,.28,mp.y)),fillAA(dPatch,pAA)*fillAA(dBody,pAA));
 // 4. Sparkling GOLD SEQUIN cabaret vest + cheeky crimson bow tie!
 float dVest=smin(sdCapSeg(mp,vec2(-.08,.08),vec2(-.10,-.20),.105,.095),sdCapSeg(mp,vec2(.08,.08),vec2(.10,-.20),.105,.095),.03);
 // Deep V-neck notch exposing the glowing cream chest!
 float dVCut=sdTri(mp,vec2(-.11,.18),vec2(.11,.18),vec2(0.,-.10));
 dVest=max(dVest,-dVCut);
 float vMask=fillAA(dVest,pAA)*fillAA(dBody+.005,pAA);
 vec2 seqG=floor(mp*22.);
 float sqH=hash21(seqG);
 float sqTw=.45+.55*sin(clock*(4.2+sqH*5.2)+sqH*12.);
 vec3 vCol=mix(goldSh,goldBase,.45+.55*smoothstep(-.22,.14,mp.y));
 vCol=mix(vCol,goldHi,smoothstep(.58,.96,sqTw)*.88);
 pic=mix(pic,vCol,vMask);
 // Cute oversized crimson-magenta cabaret bow tie right beneath her chin!
 vec2 bowP=mp-vec2(0.,.19);
 float dBowL=sdTri(bowP,vec2(0.,0.),vec2(-.105,.046),vec2(-.105,-.046))-.012;
 float dBowR=sdTri(bowP,vec2(0.,0.),vec2(.105,.046),vec2(.105,-.046))-.012;
 float dBowK=sdEllipse(bowP,vec2(.032,.028));
 pic=mix(pic,vec3(.92,.06,.32),fillAA(min(dBowL,dBowR),pAA));
 pic=mix(pic,vec3(1.18,.28,.56),fillAA(dBowK,pAA));
 // 5. Exuberant showbiz Astrid mink head + jaunty mini cabaret top hat!
 vec2 hp=rot2(mp-vec2(0.,.40),.08-groove*.5);
 float dEarL=sdEllipse(hp-vec2(-.16,.17),vec2(.082,.098));
 float dEarR=sdEllipse(hp-vec2(.16,.17),vec2(.082,.098));
 float dSkull=sdEllipse(hp-vec2(0.,.02),vec2(.22,.165));
 float dMuz=sdEllipse(hp-vec2(0.,-.06),vec2(.155,.108));
 float dHead=smin(smin(dSkull,min(dEarL,dEarR),.04),dMuz,.06);
 pic=mix(pic,inkRim,.68*fillAA(dHead-.015,pAA));
 vec3 hCol=mix(mSh,mOrange,.40+.60*smoothstep(-.16,.20,hp.y));
 hCol=mix(hCol,mHi,.42*exp(-((hp.y-.16)*(hp.y-.16))*50.));
 pic=mix(pic,hCol,fillAA(dHead,pAA));
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(-.16,.16),vec2(.042,.052)),pAA)*.8);
 pic=mix(pic,vec3(.78,.24,.12),fillAA(sdEllipse(hp-vec2(.16,.16),vec2(.042,.052)),pAA)*.8);
 // Continuous cream muzzle
 pic=mix(pic,mCream,fillAA(sdEllipse(hp-vec2(0.,-.07),vec2(.12,.078)),pAA)*fillAA(dHead,pAA));
 // Sparkling joyful wide eyes!
 for(int i=0;i<2;i++){
  float sSide=i==0?-1.:1.;
  vec2 eP=hp-vec2(sSide*.084,.048);
  pic=mix(pic,mDark,fillAA(sdEllipse(eP,vec2(.042,.050)),pAA*.8));
  pic=mix(pic,vec3(1.36,1.34,1.28),fillAA(length(eP-vec2(-.012,.016))-.015,pAA*.65));
  float lash=strokeAA(eP.y-(.038-3.0*eP.x*eP.x),.009,pAA*.8)*step(-.05,eP.x)*step(eP.x,.05);
  pic=mix(pic,mDark,lash);
 }
 // Subtle warm rosy disco blush cheeks (keeps unmistakably orange mink fur!)
 float blL=exp(-dot(hp-vec2(-.13,-.02),hp-vec2(-.13,-.02))*95.);
 float blR=exp(-dot(hp-vec2(.13,-.02),hp-vec2(.13,-.02))*95.);
 pic=mix(pic,vec3(1.06,.22,.44),.28*clamp(blL+blR,0.,1.)*fillAA(dHead,pAA));
 // Wide exuberant open grin + glossy dark nose + whiskers!
 vec2 smP=hp-vec2(0.,-.095);
 float dSmile=max(sdEllipse(smP,vec2(.085,.046)),smP.y-.004);
 pic=mix(pic,vec3(.68,.04,.16),fillAA(dSmile,pAA*.8));
 vec2 nP=hp-vec2(0.,-.032);
 pic=mix(pic,mDark,fillAA(sdEllipse(nP,vec2(.046,.032)),pAA*.8));
 pic=mix(pic,vec3(1.26,1.20,1.12),fillAA(length(nP-vec2(-.012,.010))-.012,pAA*.65));
 drawWhiskers(pic,hp-vec2(0.,-.05),vec3(.48,.18,.08),1.,pAA);
 drawWhiskers(pic,hp-vec2(0.,-.05),vec3(.48,.18,.08),-1.,pAA);
 // Tiny jaunty mini black-and-gold cabaret top hat tilted playfully over right ear!
 vec2 hatP=rot2(hp-vec2(.12,.22),-.28);
 float dBrim=sdEllipse(hatP-vec2(0.,-.04),vec2(.11,.028));
 float dCrown=roundBox(hatP-vec2(0.,.04),vec2(.068,.085),.016);
 float dHatBand=roundBox(hatP-vec2(0.,-.012),vec2(.070,.018),.006);
 pic=mix(pic,vec3(.028,.020,.048),fillAA(min(dBrim,dCrown),pAA));
 pic=mix(pic,goldHi,fillAA(dHatBand,pAA));
 // Crisp jazz-hands stage sparkle flares!
 pic=mix(pic,vec3(1.36,1.16,.58),star4(mp-vec2(-.58,.46),.09*(.78+.22*sin(clock*5.2)),pAA));
 pic=mix(pic,vec3(1.24,.48,1.16),star4(mp-vec2(.60,.44),.09*(.76+.24*sin(clock*4.8+2.4)),pAA));
 return pic;
}
 void main(){
  vec2 p=st;
  float aa=max(.0014,fwidth(p.y)*.65);
  float dayMix=daylight;
  // Palette (tone-map-compensated linear RGB)
  vec3 colAmber=vec3(.85,.34,.042);   // Prompt #e5a23a
  vec3 colTeal=vec3(.05,.38,.35);     // Model #3fa7a1
  vec3 colOrange=vec3(1.02,.15,.018); // KSampler Astrid #F26B21
  vec3 colViolet=vec3(.25,.09,.84);   // VAE #8a56e2
  vec3 colCoral=vec3(.72,.14,.065);   // Preview #d46b48
  vec3 colGold=vec3(1.18,.65,.16);    // Warm pulse gold #ffcf70

  // Dark slate workspace (#151822) shifting warmly between night & day
  vec3 bgNight=vec3(.0065,.0078,.015);
  vec3 bgDay=vec3(.015,.017,.027);
  vec3 col=mix(bgNight,bgDay,dayMix);
  // Soft warm radial studio vignette
  float r=length(p*vec2(.72,1.));
  col+=mix(vec3(.009,.006,.016),vec3(.014,.009,.010),dayMix)*exp(-r*r*2.4);
  // Crisp subtle dot grid characteristic of ComfyUI canvas
  vec2 gp=fract((p+vec2(.03,.02))/.072)-.5;
  float dotD=length(gp)*.072;
  float dots=fillAA(dotD-.0052,aa);
  col+=mix(vec3(.024,.027,.048),vec3(.032,.034,.052),dayMix)*dots;
  // Soft inner screen bezel shadow
  float edgeD=roundBox(p,vec2(.736,.496),.012);
  col*=mix(.72,1.,smoothstep(-.05,.02,-edgeD));

  // Sync pipeline progress with starScreen() uniforms & continuous random generation cycle
  float run=clamp(amount/8.,0.,1.);
  float isActive=step(amount,7.999);
  float idleCy=fract(clock*.21);
  float ambPeriod=clock*.13;
  float ambPhase=fract(ambPeriod);
  float ambGen=floor(ambPeriod);
  float ambUp=smoothstep(.04,.66,ambPhase);
  float ambHoldDown=1.-smoothstep(.92,1.,ambPhase);
  float ambDenoise=ambUp*ambHoldDown;
  float ambFlash=smoothstep(.64,.72,ambPhase)*(1.-smoothstep(.72,.87,ambPhase));
  float runDenoise=smoothstep(.16,.90,run);
  float denoise=mix(ambDenoise,runDenoise,isActive);
  float flash=max(burst,ambFlash*(1.-isActive));
  float genSeed=ambGen+isActive*17.;
  float gHash=hash21(vec2(genSeed,3.71));
  float gHash2=hash21(vec2(genSeed,9.13));
  // Pseudo-random permutation across 4 distinct artworks (visits all 4 per block in varied order)
  float blockId=floor(genSeed*.25);
  float permBase=mod(genSeed,4.);
  float permOff=mod(floor(hash21(vec2(blockId,4.17))*3.)+blockId,4.);
  float permFlip=step(.5,hash21(vec2(blockId,9.73)));
  float stepSlot=permBase;
  if(permBase>.5&&permBase<1.5)stepSlot=mix(2.,3.,permFlip);
  else if(permBase>1.5&&permBase<2.5)stepSlot=1.;
  else if(permBase>2.5)stepSlot=mix(3.,2.,permFlip);
  float subjIdx=mod(stepSlot+permOff,4.);
  // Subject-matched subtle accent tint on Preview header
  vec3 prevAccent=colCoral;
 if(subjIdx<.5)prevAccent=vec3(.92,.14,.22);           // Red-carpet crimson
 else if(subjIdx<1.5)prevAccent=vec3(.84,.18,.34);      // French mink burgundy
 else if(subjIdx<2.5)prevAccent=vec3(.96,.24,.46);      // Beach glam hot pink
 else prevAccent=vec3(1.06,.62,.14);                    // Disco cabaret gold

  // Minimal warm ComfyUI top toolbar strip spanning full width [-.70, +.70]
  vec2 tbC=vec2(0.,.412),tbH=vec2(.700,.036);
  float tb=fillAA(roundBox(p-tbC,tbH,.014),aa);
  col=mix(col,mix(vec3(.012,.015,.028),vec3(.022,.025,.038),dayMix),tb);
  col=mix(col,vec3(.035,.04,.065),strokeAA(roundBox(p-tbC,tbH,.014),.0025,aa));
  // 3 tiny status dots on left of toolbar
  for(int i=0;i<3;i++){
   vec3 dc=i==0?colOrange:(i==1?colAmber:colTeal);
   col=mix(col,dc*.88,fillAA(length(p-vec2(-.655+float(i)*.030,.412))-.0090,aa));
  }
  // Subtle workflow tab pills + seed pill in toolbar
  col=mix(col,vec3(.06,.065,.095),fillAA(roundBox(p-vec2(-.41,.412),vec2(.092,.011),.006),aa));
  col=mix(col,vec3(.04,.045,.07),fillAA(roundBox(p-vec2(-.21,.412),vec2(.062,.009),.005),aa));
  col=mix(col,prevAccent*(.36+.22*denoise),fillAA(roundBox(p-vec2(.44,.412),vec2(.048,.010),.005),aa));
  // Queue button pill on right (flashes brightly when a run queues/finishes)
  float queueHot=clamp((1.-inkOn)*1.4+burst*.95+ambFlash*.55*(1.-isActive),0.,1.2);
  vec2 qbC=vec2(.608,.412),qbH=vec2(.072,.022);
  float qb=fillAA(roundBox(p-qbC,qbH,.011),aa);
  col=mix(col,colOrange*(.72+.95*queueHot),qb);
  col=mix(col,vec3(1.2,.95,.72),fillAA(roundBox(p-qbC,vec2(.036,.0055),.003),aa)*qb*.85);

  // Per-node activation glow
  float actPrompt=mix(.18+.16*sin(clock*1.4),smoothstep(0.,.08,run)*(1.-smoothstep(.26,.40,run)),isActive);
  float actModel=mix(.16+.12*sin(clock*1.4+1.1),smoothstep(.08,.18,run)*(1.-smoothstep(.34,.48,run)),isActive);
  float actSamp=mix(.24+.22*sin(clock*1.8+2.2)*step(ambPhase,.74),smoothstep(.18,.30,run)*(1.-smoothstep(.76,.92,run)),isActive);
  float actVae=mix(.18+.16*smoothstep(.58,.72,ambPhase)*(1.-smoothstep(.72,.90,ambPhase)),smoothstep(.68,.78,run)*(1.-smoothstep(.90,1.,run)),isActive);
  float actPrev=mix(.42+.35*smoothstep(.58,.76,ambPhase)+.28*flash,smoothstep(.76,.92,run),isActive)+burst*.85;

  // Compact ComfyUI node graph on LEFT ~42% (x: [-0.70, -0.085])
  // HUGE Generated Image Preview window on RIGHT ~55% (x: [0.00, +0.70], y: [-0.35, +0.34])
  vec2 cP=vec2(-.565,.178), hP=vec2(.135,.152);
  vec2 cM=vec2(-.565,-.178),hM=vec2(.135,.148);
  vec2 cK=vec2(-.220,.116), hK=vec2(.135,.214);
  vec2 cV=vec2(-.220,-.242),hV=vec2(.135,.084);
  vec2 cR=vec2(.350,-.005), hR=vec2(.350,.345);

  // Port positions
  vec2 pPromptOut=vec2(cP.x+hP.x,.192);
  vec2 pModelOut=vec2(cM.x+hM.x,-.118);
  vec2 pClipOut=vec2(-.515,cM.y+hM.y);
  vec2 pClipIn=vec2(-.515,cP.y-hP.y);
  vec2 pKInCond=vec2(cK.x-hK.x,.192);
  vec2 pKInModel=vec2(cK.x-hK.x,.018);
  vec2 pKOut=vec2(cK.x+.034,cK.y-hK.y);
  vec2 pVIn=vec2(cV.x-.034,cV.y+hV.y);
  vec2 pVOut=vec2(cV.x+hV.x,cV.y+.012);
  vec2 pRIn=vec2(cR.x-hR.x,-.035);

  // Glowing Bezier Noodles (drawn behind ports, above workspace background)
  float h1=mix(fract(idleCy*1.0),clamp((run-.06)/.24,0.,1.),isActive);
  float s1=mix(.74,smoothstep(.04,.10,run)*(1.-smoothstep(.30,.38,run)),isActive);
  drawNoodle(col,p,pPromptOut,pPromptOut+vec2(.036,0.),pKInCond-vec2(.036,0.),pKInCond,colAmber,h1,s1,aa);

  float h2=mix(fract(idleCy*1.0-.14),clamp((run-.10)/.24,0.,1.),isActive);
  float s2=mix(.70,smoothstep(.08,.14,run)*(1.-smoothstep(.34,.42,run)),isActive);
  drawNoodle(col,p,pModelOut,pModelOut+vec2(.048,0.),pKInModel-vec2(.048,0.),pKInModel,colTeal,h2,s2,aa);

  // Secondary CLIP bridge from Model top edge up into Prompt bottom edge
  float hc=mix(fract(idleCy*1.0+.22),clamp((run-.02)/.18,0.,1.),isActive);
  drawNoodle(col,p,pClipOut,pClipOut+vec2(.022,.020),pClipIn+vec2(.022,-.020),pClipIn,mix(colTeal,colAmber,.5),hc,.55,aa);

  // KSampler bottom -> VAE top S-curve noodle
  float h3=mix(fract(idleCy*1.0-.42),clamp((run-.64)/.20,0.,1.),isActive);
  float s3=mix(.82,smoothstep(.60,.68,run)*(1.-smoothstep(.85,.93,run)),isActive);
  drawNoodle(col,p,pKOut,pKOut+vec2(0.,-.030),pVIn+vec2(0.,.030),pVIn,colViolet,h3,s3,aa);

  // VAE right -> BIG Preview left luminous noodle across center gutter
  float h4=mix(fract(idleCy*1.0-.62),clamp((run-.78)/.20,0.,1.),isActive);
  float s4=mix(.90,smoothstep(.76,.82,run)*(1.-smoothstep(.96,1.,run)),isActive)+flash*.45;
  drawNoodle(col,p,pVOut,pVOut+vec2(.048,0.),pRIn-vec2(.048,0.),pRIn,mix(colViolet,colGold,.58),h4,s4,aa);

  // Draw 5 rounded node cards
  drawCard(col,p,cP,hP,.048,colAmber,actPrompt,aa,dayMix);
  drawCard(col,p,cM,hM,.048,colTeal,actModel,aa,dayMix);
  drawCard(col,p,cK,hK,.052,colOrange,actSamp,aa,dayMix);
  drawCard(col,p,cV,hV,.042,colViolet,actVae,aa,dayMix);
  drawCard(col,p,cR,hR,.044,prevAccent,actPrev,aa,dayMix);

  // --- Prompt node inner content (warm text box + per-generation varied prompt lines) ---
  vec2 pwC=cP+vec2(0.,-.022),pwH=vec2(.108,.094);
  col=mix(col,vec3(.006,.007,.014),fillAA(roundBox(p-pwC,pwH,.010),aa));
  for(int i=0;i<5;i++){
   float fi=float(i);
   float varL=.016*(hash21(vec2(genSeed+fi*2.1,5.3))-.5);
   float baseLen=(i==0?.082:(i==1?.092:(i==2?.074:(i==3?.086:.048))))+varL;
   float reveal=mix(1.,smoothstep(fi*.035,fi*.035+.055,run),isActive);
   float ly=pwC.y+.056-fi*.028;
   vec2 lC=vec2(pwC.x-pwH.x+.015+baseLen*reveal*.5,ly);
   float bar=fillAA(roundBox(p-lC,vec2(max(.002,baseLen*reveal*.5),.0070),.0032),aa);
   vec3 lc=i==0?mix(colAmber,vec3(1.,.86,.62),.5):vec3(.30,.33,.44);
   col=mix(col,lc*(.7+.4*actPrompt),bar*step(.02,reveal));
  }
  float caretVis=isActive*step(run,.26)*step(.5,fract(clock*4.));
  col=mix(col,colAmber*1.2,fillAA(roundBox(p-vec2(pwC.x+.035,pwC.y-.056),vec2(.0035,.010),.001),aa)*caretVis);

  // --- Model node inner content (3 compact checkpoint selector pills) ---
  for(int i=0;i<3;i++){
   float fi=float(i);
   vec2 rowC=vec2(cM.x,cM.y+.030-fi*.052);
   col=mix(col,vec3(.006,.008,.016),fillAA(roundBox(p-rowC,vec2(.108,.018),.007),aa));
   float pillW=i==0?.068:(i==1?.050:.060);
   col=mix(col,colTeal*(.42+.35*actModel),fillAA(roundBox(p-vec2(rowC.x-.088+pillW*.5,rowC.y),vec2(pillW*.5,.0062),.003),aa));
   col=mix(col,vec3(.35,.44,.50),fillAA(length(p-vec2(rowC.x+.085,rowC.y))-.0065,aa));
  }

  // --- KSampler node inner content (status dot, parameter rows, animated Astrid-orange progress bar!) ---
  float livePulse=.7+.3*sin(clock*5.5);
  col=mix(col,colGold*(.8+1.1*actSamp*livePulse),fillAA(length(p-vec2(cK.x+hK.x-.026,cK.y+hK.y-.026))-.0095,aa));
  for(int i=0;i<4;i++){
   float fi=float(i);
   vec2 rowC=vec2(cK.x,cK.y+.098-fi*.050);
   col=mix(col,vec3(.006,.007,.014),fillAA(roundBox(p-rowC,vec2(.110,.016),.0065),aa));
   float lw=i==0?.052:(i==1?.038:(i==2?.066:.046));
   col=mix(col,vec3(.26,.28,.39),fillAA(roundBox(p-vec2(rowC.x-.094+lw*.5,rowC.y),vec2(lw*.5,.0052),.0025),aa));
   float vw=i==0?.024:(i==1?.032:(i==2?.020:.034));
   col=mix(col,colOrange*(.48+.36*actSamp),fillAA(roundBox(p-vec2(rowC.x+.092-vw*.5,rowC.y),vec2(vw*.5,.0060),.003),aa));
  }
  // Animated KSampler progress bar synchronized with denoising progress!
  float sampP=mix(denoise,clamp((run-.18)/.58,0.,1.),isActive);
  vec2 pbC=vec2(cK.x,cK.y-hK.y+.056),pbH=vec2(.110,.024);
  col=mix(col,vec3(.004,.005,.011),fillAA(roundBox(p-pbC,pbH,.010),aa));
  float pbTrack=fillAA(roundBox(p-pbC,pbH-.004,.008),aa);
  float fillX=pbC.x-pbH.x+.005;
  float fillW=max(.004,(pbH.x*2.-.010)*sampP);
  float pbFill=fillAA(roundBox(p-vec2(fillX+fillW*.5,pbC.y),vec2(fillW*.5,pbH.y-.006),.006),aa)*pbTrack;
  float gradU=clamp((p.x-fillX)/(pbH.x*2.-.010),0.,1.);
  float gs=gradU-sampP;
  float shimmer=mix(.88+.12*sin(gradU*14.-clock*4.2),.95+.48*exp(-gs*gs*100.),max(isActive,step(denoise,.98)));
  vec3 barCol=mix(colOrange,colGold,gradU*.85)*shimmer;
  col=mix(col,barCol,pbFill);
  float headD=length(p-vec2(fillX+fillW,pbC.y));
  col+=vec3(1.5,1.05,.52)*exp(-headD*headD*2400.)*step(.02,sampP)*step(sampP,.995);

  // --- VAE node inner content (compact latent->image orb + decode bars) ---
  vec2 voC=vec2(cV.x-.058,cV.y-.020);
  float voR=.036;
  float ringD=abs(length(p-voC)-voR);
  col=mix(col,colViolet*(.48+.72*actVae),fillAA(ringD-.006,aa));
  float coreG=exp(-dot(p-voC,p-voC)*1200.);
  col+=mix(colViolet,colGold,.42)*coreG*(.52+.85*actVae);
  float orbA=clock*2.4;
  vec2 orbP=voC+vec2(cos(orbA),sin(orbA))*.020;
  col+=vec3(.95,.75,1.25)*fillAA(length(p-orbP)-.0075,aa)*(.6+.5*actVae);
  // Tiny horizontal latent decode indicator rows right of orb
  for(int i=0;i<2;i++){
   float fi=float(i);
   vec2 drC=vec2(cV.x+.042,cV.y-.004-fi*.032);
   col=mix(col,vec3(.006,.008,.016),fillAA(roundBox(p-drC,vec2(.062,.010),.005),aa));
   float dw=mix(denoise,clamp((run-.66)/.22,0.,1.),isActive)*(.108);
   col=mix(col,mix(colViolet,colGold,.35+.35*fi)*(.55+.45*actVae),fillAA(roundBox(p-vec2(drC.x-.054+max(.003,dw)*.5,drC.y),vec2(max(.003,dw)*.5,.0052),.0025),aa));
  }

  // --- BIG Generated Image Preview window (~55% right side of monitor!) ---
  vec2 imC=vec2(cR.x,cR.y-.023),imH=vec2(.332,.308);
  float imMask=fillAA(roundBox(p-imC,imH,.016),aa);
  // Tiny live badge dot in Preview header right corner
  col=mix(col,mix(prevAccent,colGold,.5)*(.8+.8*flash+.25*livePulse),fillAA(length(p-vec2(cR.x+hR.x-.028,cR.y+hR.y-.022))-.0095,aa));
  // Subtle subject-index dots in Preview header (4 slots, active slot glowing!)
  for(int i=0;i<4;i++){
   float fi=float(i);
   float activeSlot=1.-step(.5,abs(subjIdx-fi));
   col=mix(col,mix(vec3(.08,.09,.13),prevAccent*1.25,activeSlot),fillAA(length(p-vec2(cR.x+hR.x-.120+fi*.022,cR.y+hR.y-.022))-.006,aa));
  }
  // Isotropic preview coordinates: y in [-1, +1], x in [-1.078, +1.078]
  vec2 qRaw=(p-imC)/imH.y;
  float iaa=max(.006,fwidth(qRaw.y)*.72);
  if(imMask>.001){
   // Coarse latent pixel-grid quantization resolving smoothly into razor-sharp art
   float dSq=denoise*denoise;
   float blockRes=mix(9.,96.,dSq);
   vec2 q=mix((floor(qRaw*blockRes)+.5)/blockRes,qRaw,smoothstep(.56,.90,denoise));
   float pAA=max(iaa,mix(.16,0.,smoothstep(0.,.84,denoise)));
   // Uniform branch executes only the active randomly-chosen subject per frame
   vec3 pic=vec3(0.);
   if(subjIdx<.5){
   pic=genRedCarpetMink(q,pAA,gHash,gHash2,clock,denoise);
  }else if(subjIdx<1.5){
   pic=genFrenchMink(q,pAA,gHash,gHash2,clock,denoise);
  }else if(subjIdx<2.5){
   pic=genBeachGlamMink(q,pAA,gHash,gHash2,clock,denoise);
  }else{
   pic=genDiscoMink(q,pAA,gHash,gHash2,clock,denoise);
   }
   // Progressive diffusion denoising: colorful latent Gaussian noise -> blurry shapes -> crisp artwork
   float frameTick=floor(clock*9.)*step(denoise,.96);
   float noiseRes=mix(10.,42.,denoise);
   vec2 nCell=floor(qRaw*noiseRes);
   vec3 gNoise=vec3(
    hash21(nCell+vec2(genSeed*1.7+frameTick*.13,2.3))+hash21(nCell*1.7+vec2(5.1,genSeed+frameTick*.09))-1.,
    hash21(nCell+vec2(genSeed*2.9+frameTick*.17,7.1))+hash21(nCell*1.9+vec2(1.3,genSeed+frameTick*.11))-1.,
    hash21(nCell+vec2(genSeed*4.1+frameTick*.11,11.7))+hash21(nCell*2.3+vec2(8.9,genSeed+frameTick*.07))-1.
   );
   vec3 latTint=mix(vec3(.09,.04,.22),vec3(.56,.14,.32),clamp(gNoise.x*.5+.5,0.,1.));
   latTint+=vec3(.38,.12,.04)*clamp(gNoise.y,0.,1.);
   latTint+=vec3(.04,.22,.28)*clamp(gNoise.z,0.,1.);
   float noiseMix=1.-smoothstep(.04,.78,denoise);
   vec3 thumb=mix(pic,latTint,noiseMix*.90);
   float sigma=mix(.46,0.,denoise*sqrt(max(denoise,0.)))*smoothstep(0.,.18,1.-denoise);
   thumb=max(thumb+gNoise*sigma*vec3(.55,.32,.48),vec3(0.));
   // Subtle warm-gold completion flash when a generation finishes
   thumb+=mix(prevAccent,vec3(1.15,.82,.56),.55)*flash*exp(-dot(qRaw,qRaw)*.65)*.34;
   // Sleek denoising step progress bar tucked along bottom edge of preview window
   float barFade=step(denoise,.985)*smoothstep(-.02,.04,denoise);
   float bY=step(qRaw.y,-.945);
   float bU=(qRaw.x/(imH.x/imH.y))*.5+.5;
   float bFill=step(bU,denoise);
   thumb=mix(thumb,mix(vec3(.02,.02,.04),mix(colOrange,colGold,denoise)*1.15,bFill),bY*barFade*.90);
   col=mix(col,thumb,imMask);
  }
  // Crisp inner preview frame border with subtle flash accent
  col=mix(col,mix(vec3(.055,.060,.088),mix(prevAccent,colGold,.55),flash),strokeAA(roundBox(p-imC,imH,.016),.0034,aa));

  // Draw crisp output/input ports on top of card borders
  drawPort(col,p,pPromptOut,colAmber,actPrompt,aa);
  drawPort(col,p,pModelOut,colTeal,actModel,aa);
  drawPort(col,p,pClipOut,mix(colTeal,colAmber,.5),actModel,aa);
  drawPort(col,p,pClipIn,mix(colTeal,colAmber,.5),actPrompt,aa);
  drawPort(col,p,pKInCond,colAmber,actSamp,aa);
  drawPort(col,p,pKInModel,colTeal,actSamp,aa);
  drawPort(col,p,pKOut,colViolet,actSamp,aa);
  drawPort(col,p,pVIn,colViolet,actVae,aa);
  drawPort(col,p,pVOut,mix(colViolet,colGold,.58),actVae,aa);
  drawPort(col,p,pRIn,mix(colViolet,colGold,.58),actPrev,aa);

  // Subtle brief queue pulse dimmer on click (respects inkOn uniform)
  col*=mix(.62,1.,inkOn);
  // Gentle warm screen glow on burst completion
  col+=vec3(.045,.024,.008)*burst;
 // Brief red OOM glitch flicker synced with the bandaid GPU crash cycle
 if(gpuCrash>.001){
  float errFlick=.66+.34*sin(clock*34.)*sin(clock*19.);
  float gBand=step(.72,hash21(vec2(floor(p.y*22.),floor(clock*18.))));
  float scan=.88+.12*sin(p.y*160.+clock*24.);
  vec3 errCol=col*vec3(1.22,.28,.24)*scan+vec3(.28,.022,.018)*errFlick;
  errCol+=vec3(.72,.12,.08)*gBand*.36;
  // Compact crimson "OOM" alert modal centered on the ComfyUI monitor
  vec2 mc=vec2(0.,.012),mh=vec2(.275,.118);
  float mBox=roundBox(p-mc,mh,.018);
  float mIn=fillAA(mBox,aa);
  float mRim=strokeAA(mBox,.0065,aa);
  errCol=mix(errCol,vec3(.085,.008,.012),mIn*.90);
  errCol=mix(errCol,vec3(1.25,.16,.12)*(.75+.35*errFlick),mRim);
  // Crisp SDF "O O M" letters
  float dO1=abs(sdEllipse(p-vec2(-.114,.014),vec2(.040,.052)))-.011;
  float dO2=abs(sdEllipse(p-vec2(.000,.014),vec2(.040,.052)))-.011;
  float dM1=sdSeg(p,vec2(.074,-.038),vec2(.074,.064))-.011;
  float dM2=sdSeg(p,vec2(.074,.064),vec2(.114,.008))-.011;
  float dM3=sdSeg(p,vec2(.114,.008),vec2(.154,.064))-.011;
  float dM4=sdSeg(p,vec2(.154,-.038),vec2(.154,.064))-.011;
  float dOom=min(min(dO1,dO2),min(min(dM1,dM2),min(dM3,dM4)));
  errCol=mix(errCol,vec3(1.35,.88,.78),fillAA(dOom,aa*1.1)*mIn);
  col=mix(col,errCol,gpuCrash*(.84+.16*errFlick));
 }
  gl_FragColor=vec4(max(col,vec3(0.)),1.);
 }`
 })
 const display=new T.Mesh(new T.PlaneGeometry(.852,.576),material)
 display.name='star-panel';display.position.set(0,.006,.047)
 panel.add(display)
 const watch=watchChannel(panel,display),blue=new T.Color(0x7794ff)
 const glow=light(p,-.373,1.078,-.087,.64,1.431)
 const warm=new T.Color(0xffae71),cream=new T.Color(0xffe5ae),errRed=new T.Color(0xff3828)
 tick.push(t=>{
  now=clock.value=t
  const gs=gpuState(t)
  gpuCrash.value=gs.crashed
  const u=t-begin
  watch(t,gs,u)
  const s=(u-delay)/interval
  amount.value=u<.276?8:Math.max(0,Math.min(8,s))
  inkOn.value=1-step(0,.251,u)*step(.446,.298,u)
  const pulse=burst.value=step(3.027,3.341,u)*step(4.756,3.522,u)
  catchLight(pulse)
  const errFlick=gs.crashed*(.72+.28*sin(t*31))
  glow.powerFactor=.813+.163*daylight.value+.741*pulse+.32*errFlick+.38*studio.open+.25*studio.pulse
  glow.color.copy(warm).lerp(cream,pulse).lerp(errRed,gs.crashed*.68).lerp(blue,studio.open)
 })
 return ()=>{if(!studio.open&&now-begin>3.808)begin=now}
}
