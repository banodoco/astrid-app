// Bake local coordinates before batching. The grain follows the long axis
// even when a board is rotated. The nap stays attached to each moving limb.
export const moonlight={value:0}
const timber=new Set([0x955632,0xc88245,0x623822,0xbe7743,0xa56232,0x824827,0x774128,0x67371d,0x834726,0xb56e3e])
const nap=new Set([0xf87816,0xffedca,0xfff1d5,0xb26530,0xf26b21,0xfff0d7,0xfff9ee,0xe37a2b,0xdf6b24,0x814427,0xeee5cd,0xb84624,0xe3b888,0x261d1a,0xfaf6ee,0x8c3018])
export function stock(mesh){
 const c=mesh.userData.tint.getHex()
 const {x,y,z}=mesh.scale
 if(mesh.userData.board)return {k:mesh.geometry.type==='ExtrudeGeometry'?0:2,id:2.2+.357*mesh.userData.board%1.567,scale:[1,1,1]}
 if(mesh.userData.plume)return {k:0,id:-2,scale:[x,y,z]}
 if(mesh.userData.ground)return {k:0,id:7,scale:[1,1,1]}
 if(mesh.geometry.type==='DodecahedronGeometry'&&mesh.userData.tint.r>mesh.userData.tint.g&&x>.108)return {k:0,id:6,scale:[x,y,z]}
 if(mesh.geometry.type==='BoxGeometry'&&timber.has(c)){
  const k=x>=y&&x>=z?0:y>=z?1:2
  const p=mesh.position
  const id=3.7*p.x+11.43*p.y+5.22*p.z
  return {k,id:3+Math.sin(id*2.32),scale:[x,y,z]}
 }
 if(nap.has(c))return {k:1,id:-1,scale:[x,y,z]}
}
export function finish(material){
 // Packed linear colours span [0,2], local material coordinates [-8,8].
 material.color.setScalar(2)
 material.onBeforeCompile=s=>{
  s.uniforms.moonlight=moonlight
  s.vertexShader='attribute vec4 stock;varying vec4 fibre;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nfibre=stock*8.;')
  s.fragmentShader=`
   varying vec4 fibre;
   uniform float moonlight;
   float terrainHash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1127,.13561,.14713));
    q+=dot(q,q.zxy+28.23);
    return fract((q.x+q.z)*q.y);
   }
   float terrainField(vec2 p){
    vec2 cell=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(terrainHash(cell),terrainHash(cell+vec2(1.,0.)),f.x),
       mix(terrainHash(cell+vec2(0.,1.)),terrainHash(cell+vec2(1.)),f.x),f.y)-.5;
   }
   \n`+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
   vec3 loc=fibre.xyz;
   float pitch=length(fwidth(loc));
   if(fibre.w>5.){
    // Gentle mineral striations and smaller tufts in the turf. The
    // projected 3D coordinates avoid a seam at the longitude wrap.
    vec2 field=loc.xz+vec2(.53,.81)*loc.y;
    float resolve=1.-smoothstep(.013,.058,pitch);
    float broad=terrainField(field*4.31);
    float fleck=terrainField(field*36.+broad);
    float fine=terrainField(field*117.41)*resolve;
    float grass=smoothstep(.03,.114,diffuseColor.g-diffuseColor.b)*
          (1.-smoothstep(.009,.106,diffuseColor.r-diffuseColor.g));
    float layers=loc.y*17.+1.8*broad+.476*loc.x+1.921*loc.z;
    float stripe=smoothstep(.39,.47,fract(layers))*(1.-smoothstep(.47,.62,fract(layers)));
    float earth=.147*broad+.091*fleck+.093*fine+(.048-.116*stripe)*resolve;
    float turf=.267*broad+.239*fleck+.197*fine;
    diffuseColor.rgb*=1.+vec3(.98,1.,1.23)*mix(earth,turf,grass);
    if(fibre.w>6.5){
     float lip=1.-smoothstep(-3.42,-1.09,loc.y);
     diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.064,.883,.816),.62*lip);
    }
   }else if(fibre.w>1.){
    float id=fibre.w;
    vec2 xsec=loc.yz+vec2(.046*sin(2.5*loc.x+id*11.)+.11,.051*cos(loc.x*3.43-id*7.)-.137);
    float r=length(xsec);
    float ring=86.*r+id*12.+1.6*sin(16.*r+id)+.31*sin(loc.x*12.+id);
    float phase=cos(ring)*.086-.25*pow(.5-.5*cos(ring),5.)+.044;
    float fine=sin(ring*2.92+sin(11.*loc.x))* .039;
    float resolve=1.-smoothstep(.023,.069,pitch);
    diffuseColor.rgb*=1.+vec3(.91,1.16,1.36)*phase*resolve+fine*(1.-smoothstep(.008,.021,pitch));
   }else if(fibre.w<-.5){
    float comb=sin(245.*loc.y+23.*sin(6.*loc.x)+21.*loc.z)*sin(209.*loc.z+17.*loc.x);
    diffuseColor.rgb*=1.+.082*comb*(1.-smoothstep(.008,.024,pitch));
   }
  `).replace('#include <opaque_fragment>',`
   if(fibre.w<-1.5){
    vec3 viewDir=normalize(vViewPosition);
    float silk=1.-abs(dot(normal,viewDir));
    float upper=clamp(.54+.46*normal.y,0.,1.);
    float sheen=.019+.086*silk*silk+.038*upper;
    outgoingLight+=vec3(.48,.81,1.48)*sheen*moonlight;
   }else if(fibre.w<-.5){
    outgoingLight*=vec3(1.043,1.016,1.);
    float grazing=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
    outgoingLight+=sqrt(max(outgoingLight,vec3(0.)))*vec3(.31,.235,.184)*pow(grazing,2.5);
   }
   #include <opaque_fragment>
  `)
 }
}
