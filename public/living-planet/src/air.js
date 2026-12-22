import {T} from './kit.js'

// Bloom is extracted before tone mapping in linear HDR.
// Bound the entire pyramid by its largest (extraction) level.
export function lightScatter(){
 const levels=[4,8,16].map(divisor=>({
  divisor,buffer:new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
 }))
 const camera=new T.OrthographicCamera(-1,1,1,-1,0,1),scene=new T.Scene()
 const uniforms={source:{value:null},pixel:{value:new T.Vector2()},extract:{value:false},threshold:{value:0}}
 const mat=new T.ShaderMaterial({
  uniforms,depthWrite:false,depthTest:false,
  vertexShader:`
   varying vec2 coord;
   void main(){
    coord=uv;
    gl_Position=vec4(position.xy,0.,1.);
   }`,
  fragmentShader:`
   varying vec2 coord;
   uniform sampler2D source;
   uniform vec2 pixel;
   uniform bool extract;
   uniform float threshold;
   vec3 tap(vec2 xy){
    vec3 light=texture2D(source,coord+pixel*xy).rgb;
    if(extract){
     float l=dot(light,vec3(.34,.56,.10));
     light=min(light,vec3(3.8))*smoothstep(.62*threshold,1.46*threshold,l);
    }
    return light;
   }
   void main(){
    vec3 c=tap(vec2(0.))*4.;
    // Each axial tap used to be fetched twice at half weight.
    c+=2.*(tap(vec2(1.,1.))+tap(vec2(-1.,1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,-1.)));
    c+=tap(vec2(2.,0.))+tap(vec2(-2.,0.))+tap(vec2(0.,2.))+tap(vec2(0.,-2.));
    gl_FragColor=vec4(c/16.,1.);
   }`
 })
 scene.add(new T.Mesh(new T.PlaneGeometry(2,2),mat))
 return {
  near:{value:levels[1].buffer.texture},wide:{value:levels[2].buffer.texture},
  draw(renderer,input,day){
   const w=input.width,h=input.height
   const edge=Math.max(w,h),base=Math.min(edge/4,640)
   uniforms.threshold.value=.363+day*.711
   for(const {buffer,divisor} of levels){
    buffer.setSize(Math.ceil(w/edge*base*4/divisor),Math.ceil(h/edge*base*4/divisor))
    uniforms.source.value=input.texture
    uniforms.pixel.value.set(1/input.width,1/input.height)
    uniforms.extract.value=divisor===4
    renderer.setRenderTarget(buffer);renderer.render(scene,camera)
    input=buffer
   }
  }
 }
}

// Low contrast drifting cloud banks in daylight. At night two irregular
// curtains fold across the upper sky. Use cylindrical coordinates so a
// full turn closes without a seam. The meteor remains a separate layer.
export const atmosphereGLSL=`
uniform sampler2D bloomNear,bloomWide;
uniform float clock,azimuth;
uniform vec2 twilight;
float hashSky(vec2 p){
 vec3 q=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
 q+=dot(q,q.yzx+19.19);
 return fract((q.x+q.y)*q.z);
}
float cloudNoise(vec2 p){
 vec2 a=floor(p),b=fract(p);
 b=b*b*(3.-2.*b);
 return mix(mix(hashSky(a),hashSky(a+vec2(1.,0.)),b.x),
  mix(hashSky(a+vec2(0.,1.)),hashSky(a+vec2(1.,1.)),b.x),b.y);
}
vec4 highSky(vec2 uv){
 vec2 p=(uv-.5)*vec2(res.x/res.y,1.);
 float time=clock*.047;
 float nearPole=smoothstep(-.22,.283,p.y);
 float x=azimuth+.816*p.x;
 float edge=twilight.x+twilight.y;
 float wisp=0.;
 if(day>.035||edge>.035){
  vec2 c=p*vec2(4.,13.)+vec2(.9*sin(azimuth)-time*.51,.68*cos(azimuth));
  float field=.56*cloudNoise(c)+.26*cloudNoise(c*2.31+time)+.128*cloudNoise(c*5.19);
  wisp=(.353*day+.391*edge)*smoothstep(.461,.778,field)*(.36+.64*nearPole);
 }
 float glow=0.,violet=0.;
 if(day<.977&&p.y>-.22){
  float curtain=x*8.+.76*cos(16.*x+time*2.1)+time;
  float flutes=cloudNoise(vec2(71.*sin(x*2.),4.*p.y-time));
  float hem=.146+.118*sin(curtain)+.039*cos(23.*x+time);
  float y=p.y-hem+.011*flutes;
  float ray=.379+.621*flutes;
  float arc=smoothstep(-.084,.026,y)*exp(-max(0.,y)*9.817);
  float dust=smoothstep(-.142,.011,y)*exp(-max(0.,y)*4.773);
  float strength=(1.-day)*(1.-.91*edge)*nearPole*(.8+.2*sin(x*4.-time));
  glow=.176*arc*ray*strength;
  violet=.227*dust*strength*(.43+.57*smoothstep(-.044,.173,y));
 }
 vec3 cloud=mix(vec3(1.,.977,.909),vec3(1.,.779,.693),edge);
 vec3 c=cloud*wisp+vec3(.327,.895,.811)*glow+vec3(.533,.447,.947)*violet;
 return vec4(c,wisp+glow+violet)*smoothstep(0.,.072,min(uv.y,1.-uv.y));
}
vec3 radiance(vec2 uv){
 vec2 d=vec2(5.)/res;
 vec3 wide=texture2D(bloomWide,uv).rgb*.36;
 wide+=.16*(texture2D(bloomWide,uv+d).rgb+texture2D(bloomWide,uv-d).rgb+
   texture2D(bloomWide,uv+vec2(d.x,-d.y)).rgb+texture2D(bloomWide,uv+vec2(-d.x,d.y)).rgb);
 vec3 halo=.387*texture2D(bloomNear,uv).rgb+.613*wide;
 return halo*mix(vec3(.423,.383,.341),vec3(.196,.139,.098),day);
}
`
