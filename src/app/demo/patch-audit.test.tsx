import {act,waitFor} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {useTimelineStoreApi} from '@/tools/video-editor/hooks/timelineStore.ts';
import {mountAstridDemo} from './index.tsx';
const player=vi.hoisted(()=>({play(){},pause(){},seek(){}}));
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
it('reports actual applied, duplicate, conflict and failed outcomes only when opted in',async()=>{
 const container=document.createElement('div');document.body.appendChild(container);
 let mount:ReturnType<typeof mountAstridDemo>;
 act(()=>{mount=mountAstridDemo(container,{workspace:{id:'p',projectName:'P',timelineId:'t',timelineName:'T',seed:{config:{output:{resolution:'1280x720',fps:24,file:'demo.mp4'},tracks:[],clips:[]}}},extensions:[],chat:false,patchAudit:true});});
 await waitFor(()=>expect(mount!.controller?.ready()).toBe(true));const controller=mount!.controller!;
 const patch={version:0,operations:[{op:'track.add' as const,target:'track-1',payload:{kind:'visual',label:'Test'}}]};
 act(()=>expect(controller.applyPatch('one',patch)).toEqual({id:'one',outcome:'applied'}));
 act(()=>expect(controller.applyPatch('one',structuredClone(patch))).toEqual({id:'one',outcome:'duplicate'}));
 expect(()=>controller.applyPatch('one',{...patch,operations:[]})).toThrow(/conflict/i);
 expect(()=>controller.applyPatch('bad',{version:999999,operations:[]})).toThrow();
 const retry={version:0,operations:[{op:'track.add' as const,target:'retry-track',payload:{kind:'visual'}}]};
 act(()=>expect(controller.applyPatch('bad',retry)).toEqual({id:'bad',outcome:'applied'}));
 act(()=>expect(controller.applyPatch('bad',structuredClone(retry))).toEqual({id:'bad',outcome:'duplicate'}));
 expect(store.getState().data.data?.config.tracks.filter(track=>track.id==='retry-track')).toHaveLength(1);
 expect(controller.readPatchAudit?.()).toEqual([{id:'one',outcome:'applied'},{id:'one',outcome:'duplicate'},{id:'one',outcome:'conflict',error:'Conflicting patch id: one'},expect.objectContaining({id:'bad',outcome:'failed'}),{id:'bad',outcome:'applied'},{id:'bad',outcome:'duplicate'}]);
 expect(store.getState().data.data?.config.tracks.filter(track=>track.id==='track-1')).toHaveLength(1);
 act(()=>mount!.dispose());container.remove();
});

it('keeps audit absent and the original void result by default',async()=>{
 const container=document.createElement('div');document.body.appendChild(container);let mount:ReturnType<typeof mountAstridDemo>;
 act(()=>{mount=mountAstridDemo(container,{workspace:{id:'p',projectName:'P',timelineId:'t',timelineName:'T',seed:{config:{output:{resolution:'1280x720',fps:24,file:'demo.mp4'},tracks:[],clips:[]}}},extensions:[],chat:false});});
 await waitFor(()=>expect(mount!.controller?.ready()).toBe(true));const controller=mount!.controller!;
 expect(controller.readPatchAudit).toBeUndefined();act(()=>expect(controller.applyPatch('one',{version:0,operations:[{op:'track.add',target:'track-1',payload:{kind:'visual'}}]})).toBeUndefined());
 act(()=>mount!.dispose());container.remove();
});
