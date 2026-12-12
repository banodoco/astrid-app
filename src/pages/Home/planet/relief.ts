import {Vector3,CatmullRomCurve3} from 'three'
const d=Math.PI/180
export const direction=(lon:number,lat:number)=>new Vector3(Math.sin(lon*d)*Math.cos(lat*d),Math.sin(lat*d),Math.cos(lon*d)*Math.cos(lat*d))
function smooth(x:number){return x<=0?0:x>=1?1:x*x*(3-2*x)}
// An ellipsoidal footprint in the tangent frame lets ridges cross either pole or seam.
function footprint([lon,lat,width,depth,angle,h]:number[]){
 const n=direction(lon,lat),e=direction(lon+90,0),s=direction(lon,lat-90)
 const a=e.clone().multiplyScalar(Math.cos(angle*d)).addScaledVector(s,Math.sin(angle*d)).multiplyScalar(1/Math.sin(width*d))
 const b=s.multiplyScalar(Math.cos(angle*d)).addScaledVector(e,-Math.sin(angle*d)).multiplyScalar(1/Math.sin(depth*d))
 return {a,b,n,h,cut:Math.cos(Math.max(width,depth)*d)}
}
const land=[
 [24,66,34,19,23,.127],[56,63,18,14,-42,.078],[-10,79,20,11,8,.034],
 [-53,49,33,19,-34,.174],[-53,61,18,13,16,.061],[-67,55,18,14,10,.065],
 [-126,45,38,19,27,.154],[-148,64,23,14,-5,.088],[137,59,31,16,-24,.153],
 [104,42,18,31,-22,.134],[74,68,22,10,14,.098],
 [35,33,21,30,44,.126],[42,17,13,15,32,.066],[67,13,24,16,-27,.114],
 [-43,11,27,17,23,.124],[-34,10,16,10,-16,.08],[-71,3,19,10,48,.112],
 [8,-6,16,32,28,.125],[16,-26,24,16,-14,.124],[23,-46,27,13,25,.141],
 [-50,-33,31,17,-28,.17],[-31,-50,20,14,-30,.086],[-74,-54,29,17,28,.163],
 [-97,-24,24,16,-23,.156],[-113,-43,32,19,-26,.128],[-147,-37,38,20,20,.172],
 [-135,20,30,18,-34,.148],[-114,22,15,13,11,.109],[-75,33,17,20,26,.101],
 [-173,-14,31,17,15,.143],[151,-39,36,13,25,.184],[112,-42,27,16,-4,.162],
 [108,13,23,13,30,.114],[130,31,38,16,-32,.17],[163,41,23,14,33,.166],
 [84,-24,15,36,12,.122],[52,-46,26,13,-13,.139],[12,-70,33,21,-24,.118],
 [121,-69,44,13,4,.121],[-168,-67,22,17,13,.138],
].map(footprint)
// Level working surfaces. Their outer limits are blended into the surrounding rock.
const clearings=[
 [0,42,23,17,6,.107],[-37,31,16,15,21,.055],[-17.5,34,7,9,0,.052],
 [-21,57,15,14,0,.09],[-4.8,17,9,7,0,.021],
 [18.75,22,18,12,0,.038],[-47.2,-16,20,13,0,.013],[-74,-7,11,9,0,.035],
 [37.5,-12,22,15,0,-.013],[59,1,10,9,0,.034],[61,-34,14,10,0,.062],[44,-32,17,7,0,.026],
 [82.5,38,19,15,0,.058],[63.75,-6,13,9,0,.017],[-63.75,24,20,14,0,.034],[-53.8,13.4,13,11,0,.034],
 [-90,40,20,14,0,.046],[-90,2,11,9,0,0],[-113,1,11,9,0,0],
 [-135,-16,22,18,0,.022],[-180,61,22,15,0,.012],[127.5,-15,23,16,0,.008],
 [157.5,22,13,11,0,0],[-20,23,11,10,0,0],
].map(footprint)
export const riverCourse=[[0,37],[0,30],[-14,26],[-20,23],[-23,17],[-14,12],[-3,6],[-24,-12]] as [number,number][]
export const lakeCourse=[[-23,-11.3],[-25,-17],[-21,-28],[-15,-39],[-13,-46]] as [number,number][]
export const course=(vertices:number[][])=>new CatmullRomCurve3(vertices.map(([x,y,w])=>new Vector3(x,y,w??0)))
const stream=course(riverCourse),pond=course(lakeCourse)
const basin=course([[146,28,0],[150,25.6,3.7],[157,22,5.1],[167,15.4,6.1],[177,10.5,9.5],[187,9.3,6.9],[194,11.4,4.2],[198,14.2,0]])
const cuts=[stream,pond,basin].map((path,i)=>path.getPoints(i===0?94:52).map(({x,y,z},j,row)=>{
 const q=j/(row.length-1)
 const w=i===2?z+1.6:i===0?3.9:3.85*(1+2.42*smooth((q-.07)/.56))*Math.sqrt(Math.max(0,1-Math.pow(Math.max(0,q-.65)/.35,2)))
 return {n:direction(x,y),w:w*d,level:i===2?0:i===1?-.056:waterLevel(q)}
}))
export function waterLevel(t:number){
 return .103*(1-smooth((t-.108)/.078))-.032*smooth((t-.606)/.09)-.024*smooth((t-.82)/.17)
}
function distanceTo(p:Vector3,feature:ReturnType<typeof footprint>){
 return feature.a.dot(p)**2+feature.b.dot(p)**2
}
export function elevation(p:Vector3){
 const {x,y,z}=p
 const fold=Math.sin(9*x+7*z-5*y)+.55*Math.cos(17*y+8*x+7*z)+.27*Math.sin(30*z+20*x)
 const crag=Math.sin(22*x-12*y+6*z)*Math.cos(25*z+13*y)
 let height=.011+.013*fold+.008*crag
 for(const r of land){
   if(p.dot(r.n)<r.cut-.04)continue
   const q=distanceTo(p,r)+fold*.071+crag*.032
   if(q<1)height+=r.h*(.79*smooth(1-q)+.21*smooth((.66-q)*4.5))
 }
 // Soften the shoulders which face into the sky, including under the tree line.
 height*=.84-.116*smooth((Math.abs(y)-.38)/.43)
 height=.18*Math.tanh(height/.18)
 for(const r of clearings){
   if(p.dot(r.n)<r.cut)continue
   height+=(r.h-height)*smooth((1-distanceTo(p,r))*1.49)
 }
 // Moist green lip, undercut bank and a sunken bed. The arch spans the original datum.
 const i=z>.39&&x<.4&&x>-.88&&y<.83&&y>-.94?0:z<-.48&&y<.7&&y>-.27?2:-1
 if(i<0)return height
 let closest=10,level=0,weight=0,bed=1
 for(let k=i;k<=(i===0?1:2);k++){
   if(k===1&&y>.16)continue
   if(k===0&&y<-.52)continue
   for(const a of cuts[k]){
     const dot=p.dot(a.n)
     if(dot<.85)continue
     const dist=Math.sqrt(Math.max(0,2-2*dot))-a.w
     // Blend nearby cross sections so feet on either side of a bend never
     // jump to the altitude of the neighbouring reach.
     if(dist<closest)closest=dist
     if(i===0&&dist<.032)bed=Math.min(bed,a.level+.125*smooth((dist+.018)/.05))
     if(i===0&&dist<.205){
       const w=Math.exp(-Math.max(0,dist+.026)*71)
       level+=a.level*w
       weight+=w
     }
   }
 }
 if(i===2)return height*(1-smooth((.21-closest)/.178))
 if(closest<.185){
   level/=Math.max(1e-12,weight)
   const lip=.023*smooth((closest+.012)/.072)*(1-smooth((closest-.06)/.125))
   const blend=smooth((.18-closest)/.172)
   height=Math.min(bed,height+(level-height)*blend+lip)
 }
 return height
}
export function heightAt(lon:number,lat:number){return elevation(direction(lon,lat))}
