import {act,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {webcrypto,createHash} from 'node:crypto';
import {forwardRef,useEffect} from 'react';
import {useTimelineStoreApi} from '@/tools/video-editor/hooks/timelineStore.ts';
import {writeStoredZip} from '@/tools/video-editor/lib/timeline-transfer-zip.ts';
import {mountAstridDemo,contract,readTimelineArchive} from './index.tsx';

const player=vi.hoisted(()=>({playing:false,play(){this.playing=true;},pause(){this.playing=false;},seek:vi.fn()}));
let store:ReturnType<typeof useTimelineStoreApi>;
vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx',()=>({RemotionPreview:forwardRef(()=>null)}));
vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx',()=>({TimelineEditorCoreBody:()=>{
 store=useTimelineStoreApi();
 useEffect(()=>{store.getState().playback.previewRef.current=player as never;return()=>{store.getState().playback.previewRef.current=null;};},[]);
 return null;
}}));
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
 expect(fetchMock.mock.calls.filter(([input])=>/\/(api|v1)\//.test(String(input)))).toHaveLength(0);
 act(()=>mount!.dispose());expect(mount!.controller).toBeNull();expect(document.querySelector('[data-editor-tour-shield]')).toBeNull();container.remove();
});
