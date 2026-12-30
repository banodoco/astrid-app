import {spine,swimmer,disturbKoi,koiGLSL} from './koi.js'
import {T,tick,step} from './kit.js'

// Four concurrent impulses. World coordinates keep ripples continuous across
// adjoining pool patches, and the height separates the tiers of the falls.
const clock={value:0}, waves=Array.from({length:4},()=>new T.Vector4(0,0,0,-10))
const strengths=new Float32Array(4)
const surface=()=>({mirror:{value:null},projection:{value:new T.Matrix4()},mirrorWeight:{value:0}})
export const daylight={value:1},gardenSurface=surface(),lowerSurface=surface()
let next=0
tick.push(t=>clock.value=t)
export function ripple(x,y,z,when=clock.value,power=1){
 disturbKoi(x,y,z,when,power)
 strengths[next]=power
 waves[next].set(x,y,z,when)
 next=(next+1)%waves.length
}

// Use the same travelling front as the shaded rings beneath the leaves.
export function waveLift(x,y,z,t){
 let lift=0
 for(let i=0;i<4;i++){
  const e=waves[i],age=t-e.w
  if(age<=0||age>=1.68||Math.abs(e.y-y)>.06)continue
  const lead=Math.hypot(x-e.x,z-e.z)-age*.72
  const f=strengths[i]*step(0,.064,age)*step(1.68,.28,age)
  lift+=f*Math.exp(-43*(lead+.074)**2)*Math.cos(43*lead)
 }
 return Math.tanh(lift)
}

const rippleField=`
 uniform float strengths[4];
 uniform vec4 waves[4];
 uniform vec4 plunge;
 float ridge(float a,float width){
  float f=a/width;
  return exp(-f*f);
 }
 void pond(vec2 p,out vec2 slope,out float foam,out float lightBand){
  float t=waterTime;
  vec3 w=vec3(dot(p,vec2(7.,12.))-1.84*t,dot(p,vec2(-16.,6.))+1.38*t,
              dot(p,vec2(4.,26.))-2.13*t+.91*sin(p.x*7.+t));
  vec3 s=sin(w);
  slope=vec2(.045*s.x-.039*s.y,.05*s.x+.026*s.y+.047*s.z);
  float pixel=max(length(dFdx(p)),length(dFdy(p)));
  float detail=1.-smoothstep(.017,.081,pixel);
  foam=0.;
  for(int i=0;i<4;i++){
   vec4 e=waves[i];
   float age=t-e.w;
   if(age>0. && age<1.68 && abs(e.y-coord.y)<.06){
    vec2 offset=p-e.xz;
    float r=length(offset);
    float lead=r-age*.72;
    float fade=strengths[i]*smoothstep(.0,.064,age)*(1.-smoothstep(.28,1.68,age));
    float crest=ridge(lead,.026+.42*pixel)+.54*ridge(lead+.14,.02+.42*pixel);
    foam+=fade*crest;
    slope+=offset/max(r,.001)*.21*fade*ridge(lead+.084,.157)*sin(43.*lead);
   }
  }
  if(plunge.w>0.){
   vec2 q=p-plunge.xy;
   vec2 axis=vec2(cos(plunge.z),-sin(plunge.z));
   q-=axis*clamp(dot(q,axis),-plunge.w,plunge.w);
   float d=length(q)+.022*(s.x+s.y);
   float wake=cos(30.*d-5.4*t+.45*s.z);
   foam+=.93*ridge(d,.205)+.37*ridge(d-.3,.21)*smoothstep(.4,.98,wake);
   slope+=q/max(.04,length(q))*.095*wake*ridge(d,.5);
  }
  vec2 refracted=p+vec2(.38,.27)*slope;
  float glint=sin(16.*refracted.x+2.4*s.x+t)+sin(21.*refracted.y+1.3*s.y-.58*t);
  lightBand=detail*(.26*ridge(glint,.23)+.42*smoothstep(1.64,2.,glint));
  slope*=.59+.41*detail;
 }`
const still=`
 vec2 tilt; float foam,caustic;
 pond(coord.xz,tilt,foam,caustic);
 vec3 waterN=normalize(vec3(-tilt.x,1.,-tilt.y));
 vec3 sight=normalize(cameraPosition-coord);
 float fresnel=pow(1.-clamp(dot(waterN,sight),0.,1.),4.);
 vec3 ref=reflect(-sight,waterN);
 float sky=smoothstep(.17,.5,ref.y+.062*sin(14.*ref.x+3.*ref.z));
 vec3 lagoon=diffuseColor.rgb*(.86+caustic+.77*tilt.y);
 lagoon=mix(lagoon,mix(vec3(.025,.27,.27),vec3(.52,.93,1.),sky),.08+.55*fresnel);
 diffuseColor.rgb=mix(lagoon,vec3(.84,1.,.985),clamp(foam,0.,.96));
`
const falling=`
 // Flight time stretches the flecks as they accelerate. Vary their
 // phases across the stream, so a bright row never crosses the sheet.
 float frac=clamp((.016-coord.y)/dropHeight,0.,1.);
 float flight=sqrt(max(.001,.024-coord.y));
 float drift=flight*12.6-waterTime*8.6;
 float x=coord.x;
 float fold=sin(19.*x+1.32*flight)+.48*sin(47.*x-.75*flight);
 float eddy=sin(1.25*drift+7.*x+1.6*fold);
 float bend=.84*fold+.38*eddy;
 float u=39.*x+bend;
 float thread=.5+.5*cos(u+.45*sin(2.3*u-.36*drift));
 float lace=.5+.5*sin(1.47*drift+8.*x+2.4*fold);
 float strands=smoothstep(.36,1.05,thread*.74+.38*lace);
 float mist=smoothstep(.72,1.,frac)*(.59+.27*lace);
 float streak=smoothstep(.75,.995,cos(drift+1.1*fold+.71*sin(u*.6)))*(.4+.54*thread);
 float pixel=max(fwidth(x),.0001);
 float grain=(1.-smoothstep(.009,.042,pixel))*smoothstep(.54,.98,cos(2.61*u+eddy));
 float flecks=grain*smoothstep(.47,.99,sin(2.46*drift-2.*bend));
 float froth=.432*strands+.268*streak+mist+.24*pow(1.-frac,14.)+.31*flecks;
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.97,1.),clamp(froth,0.,1.));
`

export function wet(mesh,h=0,impact=null,reflecting=false){
 const fall=h>0,lower=reflecting==='lower'
 const mat=new T.MeshPhongMaterial({vertexColors:true,shininess:fall?23:75,
  specular:fall?0x23505b:0x7b9f9d,side:T.DoubleSide})
 mesh.material=mat;mesh.receiveShadow=true
 mat.customProgramCacheKey=()=>fall?'cascade':lower?'inlet':reflecting?'cherry':'lagoon'
 mat.onBeforeCompile=s=>{
  Object.assign(s.uniforms,{waterTime:clock,daylight,...(lower?lowerSurface:gardenSurface),strengths:{value:strengths},dropHeight:{value:h},waves:{value:waves},
    plunge:{value:impact||new T.Vector4(0,0,0,0)}})
  s.vertexShader='varying vec3 coord;\n'+s.vertexShader.replace('#include <begin_vertex>',
   '#include <begin_vertex>\ncoord='+(fall?'position;':'(modelMatrix*vec4(position,1.)).xyz;'))
  s.fragmentShader='varying vec3 coord;uniform float waterTime,dropHeight,daylight;\n'+
   (fall?'':rippleField)+'\n'+s.fragmentShader.replace('#include <color_fragment>',
   '#include <color_fragment>\n'+(fall?falling:still))
  if(reflecting==='garden'){
   Object.assign(s.uniforms,{spine:{value:spine},swimmer:{value:swimmer}})
   s.fragmentShader=koiGLSL+'\n'+s.fragmentShader.replace('lagoon=mix(lagoon,',
    'lagoon=swimUnder(lagoon,sight,waterN,coord.xz,caustic);\n lagoon=mix(lagoon,')
  }
  if(fall){
   s.vertexShader='uniform float waterTime,dropHeight;\n'+s.vertexShader.replace('coord=position;',`
    coord=position;
    float flight=sqrt(max(.001,.024-position.y));
    float drift=flight*12.6-waterTime*8.6;
    float a=position.x*18.;
    float breakup=smoothstep(.1,.99,-position.y/dropHeight);
    transformed.z+=smoothstep(.18,.56,flight)*(.009*sin(drift+a)+.013*sin(.68*drift-a*1.7));
    transformed.x+=.012*breakup*sin(a*.5+drift*.43);
   `)
   s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    float silver=.046+.13*streak+.184*flecks+.18*mist;
    outgoingLight+=mix(vec3(.071,.197,.41),vec3(.28,.52,.69),daylight)*silver;
    #include <opaque_fragment>
   `)
  }else{
   s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    outgoingLight+=vec3(.048,.59,.83)*(1.-daylight)*foam*(.82+.22*sin(162.*coord.z+7.*waterTime));
    #include <opaque_fragment>
   `)
   if(reflecting)s.fragmentShader='uniform sampler2D mirror;uniform mat4 projection;uniform float mirrorWeight;\n'+
    s.fragmentShader.replace('#include <opaque_fragment>',`
     vec4 m=projection*vec4(coord,1.);
     vec2 uvMirror=.5+.5*m.xy/m.w+vec2(.019,.045)*tilt;
     vec4 reflected=texture2D(mirror,clamp(uvMirror,vec2(.001),vec2(.999)));
     float k=mirrorWeight*(.38+.38*fresnel)*(1.-.75*clamp(foam,0.,1.));
     k*=smoothstep(0.,.025,min(min(uvMirror.x,uvMirror.y),min(1.-uvMirror.x,1.-uvMirror.y)));
     outgoingLight=outgoingLight*(1.-k*reflected.a)+k*reflected.rgb*vec3(.87,.82,.98);
     // A broken ribbon of light follows the view under each lamp.
     vec2 along=normalize(sight.xz+vec2(.00001));
     for(int j=0;j<2;j++){
      vec2 lamp=${lower?'(j==0?vec2(5.286,-.528):vec2(1.364,-4.964))':'vec2(-2.105+1.124*float(j),3.607+.045*float(j))'};
      vec2 d=coord.xz-lamp;
      float l=dot(d,along);
      float across=dot(d,vec2(-along.y,along.x))+.54*tilt.x;
      float strip=ridge(across,.118)*ridge(l-.391,.57)*smoothstep(-.21,.14,l);
      float breakUp=.21+.79*smoothstep(.17,.89,sin(l*59.+7.*tilt.y+waterTime*2.1));
      outgoingLight+=vec3(.68,.255,.075)*strip*breakUp*(1.-daylight*.86);
     }
     #include <opaque_fragment>
    `)
  }
  if(!fall)s.fragmentShader=s.fragmentShader.replace('#include <normal_fragment_maps>',
   '#include <normal_fragment_maps>\nnormal=mat3(viewMatrix)*waterN;')
 }
 return mesh
}
