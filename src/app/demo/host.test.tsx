import {act,render,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {webcrypto,createHash} from 'node:crypto';
import {useTimelineStoreApi} from '@/tools/video-editor/hooks/timelineStore.ts';
import {writeStoredZip} from '@/tools/video-editor/lib/timeline-transfer-zip.ts';
import {mountAstridDemo,contract,readTimelineArchive,AstridDemoSurface,type DemoController} from './index.tsx';

const player=vi.hoisted(()=>({playing:false,play(){this.playing=true;},pause(){this.playing=false;},seek:vi.fn()}));
let store:ReturnType<typeof useTimelineStoreApi>;
vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx',async()=>{
 const React=await import('react');
 const {DemoPreviewCaptureContext}=await import('@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts');
 // Stand-in panel preview: publishes its player handle to the demo capture
 // bridge, which the controller drives (Plan 24 LW-2 §7).
 return {RemotionPreview:React.forwardRef(function MockRemotionPreview(){
  const slot=React.useContext(DemoPreviewCaptureContext);
  React.useLayoutEffect(()=>{
   if(!slot)return;
   const capture={previewRef:{current:player as never},observe:()=>null,flush:()=>false};
   slot.current=capture as never;
   return()=>{slot.current=null;};
  },[slot]);
  return null;
 })};
});
vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx',()=>({TimelineEditorCoreBody:()=>{store=useTimelineStoreApi();return null;}}));
afterEach(()=>vi.unstubAllGlobals());

async function archive(bad=false){
 const bytes=['first media','second media'];
 const hashes=bytes.map(value=>createHash('sha256').update(value).digest('hex'));
 const transcriptName=`transcripts/${hashes[1]}.whisper.json`;
 const values=[
  {name:'manifest.json',value:JSON.stringify({format:'astrid.timeline/1',elements:[],media:hashes.map((sha256,i)=>({sha256,size:bytes[i].length})),transcripts:[transcriptName]})},
  {name:'timeline.json',value:JSON.stringify({clips:[{id:'one'},{id:'two'}]})},
  ...hashes.map((hash,i)=>({name:`media/${hash}`,value:bad&&i===1?'wrong media!':bytes[i]})),
  {name:transcriptName,value:JSON.stringify({schema:'media.transcript/v1',media_id:`sha256:${hashes[1]}`,source_id:'whisper',segments:[{text:'words'}]})},
 ];
 const chunks:Uint8Array[]=[];
 await writeStoredZip(values.map(({name,value})=>{const data=new TextEncoder().encode(value);return {name,size:data.length,stream:()=>new ReadableStream({start(c){c.enqueue(data);c.close();}})};}),new WritableStream({write(chunk){chunks.push(chunk.slice());}}));
 return new Blob(chunks);
}

it('controls the native store and player, reads archives offline and cleans up the spotlight',async()=>{
 vi.stubGlobal('crypto',webcrypto);
 const fetchMock=vi.fn(async(input:RequestInfo|URL)=>{throw Error(`Unexpected fetch ${input}`);});vi.stubGlobal('fetch',fetchMock);
 const container=document.createElement('div');document.body.appendChild(container);
 let mount:ReturnType<typeof mountAstridDemo>;
 act(()=>{mount=mountAstridDemo(container,{workspace:{id:'p',projectName:'P',timelineId:'t',timelineName:'T',seed:{config:{output:{resolution:'1280x720',fps:24,file:'demo.mp4'},tracks:[],clips:[]}}},extensions:[],chat:false});});
 await waitFor(()=>expect(mount!.controller?.ready()).toBe(true));
 const controller=mount!.controller!;
 expect(contract.methods).toContain('applyPatch');
 const patch={version:0,operations:[{op:'track.add' as const,target:'track-1',payload:{kind:'visual',label:'Test'}}]};
 act(()=>controller.applyPatch('one',patch));
 await waitFor(()=>expect(store.getState().data.data?.config.tracks).toEqual(expect.arrayContaining([expect.objectContaining({id:'track-1'})])));
 act(()=>controller.applyPatch('one',structuredClone(patch)));
 expect(store.getState().data.data?.config.tracks.filter(track=>track.id==='track-1')).toHaveLength(1);
 expect(()=>controller.applyPatch('one',{...patch,operations:[]})).toThrow(/conflict/i);
 expect(()=>controller.applyPatch('bad',{version:0,operations:[{op:'track.add',target:'x',payload:{}}]})).toThrow();
 // A failed compilation must not reserve the id.
 expect(()=>controller.applyPatch('retry',{version:999999,operations:[{op:'track.add',target:'later',payload:{kind:'visual'}}]})).toThrow();
 act(()=>controller.applyPatch('retry',{version:0,operations:[{op:'track.add',target:'track-2',payload:{kind:'visual'}}]}));
 act(()=>controller.play());expect(player.playing).toBe(true);
 act(()=>controller.pause());expect(player.playing).toBe(false);
 act(()=>controller.play());act(()=>controller.seek(0));expect(player.playing).toBe(false);
 act(()=>controller.focus({box:{x:1,y:1,width:20,height:20},opacity:1}));
 expect(document.querySelector('[data-editor-tour-shield]')).not.toBeNull();
 const read=await readTimelineArchive(await archive());expect(read.media).toHaveLength(2);expect(read.transcripts).toHaveLength(1);expect(read.timeline.clips).toHaveLength(2);
 await expect(readTimelineArchive(await archive(true))).rejects.toThrow(/SHA-256/);
 expect(fetchMock.mock.calls.filter(([input])=>/\/(api|v1)\//.test(input instanceof Request?input.url:String(input)))).toHaveLength(0);
 act(()=>mount!.dispose());expect(mount!.controller).toBeNull();expect(document.querySelector('[data-editor-tour-shield]')).toBeNull();container.remove();
});

it('rejects partial compiler errors and unsupported operations without consuming ids, across callback changes',async()=>{
 const workspace={id:'p',projectName:'P',timelineId:'t',timelineName:'T',seed:{config:{output:{resolution:'1280x720',fps:24,file:'demo.mp4'},tracks:[],clips:[]}}};
 let controller:DemoController|null=null;
 const assign=(value:DemoController|null)=>{controller=value;};
 const view=render(<AstridDemoSurface workspace={workspace} extensions={[]} chat={false} onController={assign}/>);
 await waitFor(()=>expect(controller?.ready()).toBe(true));
 const first={version:0,operations:[{op:'clip.add' as const,target:'clip',payload:{track:'V1',at:0,clipType:'hold',hold:2}}]};
 act(()=>controller!.applyPatch('first',first));
 await waitFor(()=>expect(store.getState().data.data?.config.clips.some(clip=>clip.id==='clip')).toBe(true));
 const mixed={version:0,operations:[{op:'track.add' as const,target:'atomic',payload:{kind:'visual'}},first.operations[0]!]};
 expect(()=>controller!.applyPatch('mixed',mixed)).toThrow(/already exists/);
 expect(store.getState().data.data?.config.tracks.some(track=>track.id==='atomic')).toBe(false);
 expect(()=>controller!.applyPatch('reserved',{version:0,operations:[{op:'track.add',target:'atomic',payload:{kind:'visual'}},{op:'clip.split',target:'clip'}]})).toThrow();
 expect(store.getState().data.data?.config.tracks.some(track=>track.id==='atomic')).toBe(false);
 const assetBatch={version:0,operations:[{op:'track.add' as const,target:'asset-track',payload:{kind:'visual'}},{op:'asset.remove' as const,target:'asset'}]};
 expect(()=>controller!.applyPatch('asset-batch',assetBatch)).toThrow(/registry mutation/);
 expect(store.getState().data.data?.config.tracks.some(track=>track.id==='asset-track')).toBe(false);
 act(()=>controller!.applyPatch('asset-batch',{version:0,operations:[assetBatch.operations[0]!]}));
 const shader={scope:'clip',extensionId:'com.example.shader',contributionId:'clip-glow-shader',shaderId:'shader.clipGlow',uniforms:{intensity:0.5}};
 const replacement={scope:'clip',extensionId:'com.example.shader',contributionId:'clip-edge-shader',shaderId:'shader.clipEdge'};
 act(()=>controller!.applyPatch('shader',{version:0,operations:[{op:'clip.update',target:'clip',payload:{app:{shader}}}]}));
 await waitFor(()=>expect(store.getState().data.data?.config.clips.find(clip=>clip.id==='clip')?.app?.shader).toEqual(shader));
 const shaderBatch={version:0,operations:[{op:'track.add' as const,target:'shader-track',payload:{kind:'visual'}},{op:'clip.update' as const,target:'clip',payload:{app:{shader:replacement}}}]};
 const preview=store.getState().timelineOps!.preview(shaderBatch);
 expect(preview.fullyPreviewable).toBe(true);
 expect(preview.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({code:'timeline-patch/shader-scope-occupied',severity:'error'})]));
 expect(()=>controller!.applyPatch('shader-batch',shaderBatch)).toThrow(/already assigned/);
 expect(store.getState().data.data?.config.tracks.some(track=>track.id==='shader-track')).toBe(false);
 expect(store.getState().data.data?.config.clips.find(clip=>clip.id==='clip')?.app?.shader).toEqual(shader);
 act(()=>controller!.applyPatch('shader-batch',{version:0,operations:[shaderBatch.operations[0]!]}));
 act(()=>controller!.applyPatch('mixed',{version:0,operations:[mixed.operations[0]!]}));
 const reassign=(value:DemoController|null)=>{controller=value;};
 view.rerender(<AstridDemoSurface workspace={workspace} extensions={[]} chat={false} onController={reassign}/>);
 expect(()=>controller!.applyPatch('first',{version:0,operations:[{op:'clip.remove',target:'clip'}]})).toThrow(/conflict/i);
 act(()=>controller!.applyPatch('first',first));
 expect(store.getState().data.data?.config.clips.filter(clip=>clip.id==='clip')).toHaveLength(1);
 view.unmount();
});

it('hashes boundary lengths and multi-megabyte media with bounded reads and rejects orphan transcripts',async()=>{
 const sizes=[0,55,56,63,64,65,1024*1024+65];
 const values=sizes.map(size=>'x'.repeat(size));
 const hashes=values.map(value=>createHash('sha256').update(value).digest('hex'));
 async function makeZip(orphan=false){
  const name=`transcripts/${hashes[1]}.whisper.json`;
  const entries=[{name:'manifest.json',value:JSON.stringify({format:'astrid.timeline/1',elements:[],media:values.map((value,i)=>({sha256:hashes[i],size:value.length})).filter((_,i)=>!orphan||i!==1),transcripts:[name]})},
   {name:'timeline.json',value:'{}'},
   ...values.flatMap((value,i)=>orphan&&i===1?[]:[{name:`media/${hashes[i]}`,value}]),
   {name,value:JSON.stringify({schema:'media.transcript/v1',media_id:hashes[1],source_id:'whisper'})}];
  const chunks:Uint8Array[]=[];
  await writeStoredZip(entries.map(({name,value})=>{const data=new TextEncoder().encode(value);return {name,size:data.length,stream:()=>new ReadableStream({start(c){c.enqueue(data);c.close();}})};}),new WritableStream({write(chunk){chunks.push(chunk.slice());}}));
  return new Blob(chunks);
 }
 const good=await makeZip(),orphan=await makeZip(true);
 const original=Blob.prototype.arrayBuffer;
 const readSpy=vi.spyOn(Blob.prototype,'arrayBuffer').mockImplementation(function(this:Blob){if(this.size>1024*1024)throw Error('unbounded read');return original.call(this);});
 try {
  expect((await readTimelineArchive(good)).media).toHaveLength(sizes.length);
  await expect(readTimelineArchive(orphan)).rejects.toThrow(/undeclared media/);
 } finally {readSpy.mockRestore();}
});
