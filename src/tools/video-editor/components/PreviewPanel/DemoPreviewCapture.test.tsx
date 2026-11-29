// @vitest-environment jsdom
import React, {createRef} from 'react';
import {act,cleanup,render} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {RemotionPreview,type PreviewHandle} from './RemotionPreview.tsx';
import {DemoPreviewCaptureContext,type DemoPreviewCaptureSlot} from './demoCaptureContext.ts';
import type {ResolvedTimelineConfig} from '@/tools/video-editor/types';

vi.mock('@/tools/video-editor/compositions/TimelineRenderer',()=>({TimelineRenderer:()=>null}));
const boundary=vi.hoisted(()=>({props:null as any,frame:0,listeners:new Map<string,Set<(event:any)=>void>>() }));
vi.mock('@remotion/player',async()=>{
 const React=await import('react');
 return {Player:React.forwardRef(function Player(props:any,ref:any){
  boundary.props=props;
  React.useImperativeHandle(ref,()=>({getCurrentFrame:()=>boundary.frame,isPlaying:()=>false,seekTo:vi.fn(),play:vi.fn(),pause:vi.fn(),toggle:vi.fn(),addEventListener:(name:string,fn:any)=>{if(!boundary.listeners.has(name))boundary.listeners.set(name,new Set());boundary.listeners.get(name)!.add(fn);},removeEventListener:(name:string,fn:any)=>boundary.listeners.get(name)?.delete(fn)}),[]);
  return <div data-testid="capture-player"/>;
 })};
});
const config=(id:string):ResolvedTimelineConfig=>({output:{fps:24,resolution:'1280x720',file:'demo.mp4'},tracks:[{id:'V1',kind:'visual',label:'V1'}],clips:[{id,track:'V1',at:0,clipType:'hold',hold:2}],registry:{}});
beforeEach(()=>{vi.useFakeTimers();boundary.frame=0;boundary.listeners.clear();});
afterEach(()=>{cleanup();vi.useRealTimers();});
it('opted-in recorder flushes only the newest paused delivery and observes real player frame',()=>{
 const slot:DemoPreviewCaptureSlot={current:null},ref=createRef<PreviewHandle>(),container=createRef<HTMLDivElement>();
 const draw=(c:ResolvedTimelineConfig)=><DemoPreviewCaptureContext.Provider value={slot}><RemotionPreview ref={ref} config={c} playerContainerRef={container} onTimeUpdate={()=>{}}/></DemoPreviewCaptureContext.Provider>;
 const first=config('first'),older=config('older'),latest=config('latest');
 const view=render(draw(first));act(()=>vi.advanceTimersByTime(150));
 view.rerender(draw(older));view.rerender(draw(latest));
 expect(slot.current!.observe()!.clips[0].id).toBe('first');
 expect(slot.current!.observe()!.generation).not.toBe(slot.current!.observe()!.deliveredGeneration);
 act(()=>{expect(slot.current!.flush()).toBe(true);});
 expect(slot.current!.observe()!.clips[0].id).toBe('latest');
 expect(slot.current!.observe()!.generation).toBe(slot.current!.observe()!.deliveredGeneration);
 act(()=>vi.advanceTimersByTime(300));expect(boundary.props.inputProps.config.clips[0].id).toBe('latest');
 boundary.frame=7;act(()=>{for(const listener of boundary.listeners.get('frameupdate')??[])listener({detail:{frame:7}});});
 expect(slot.current!.observe()).toMatchObject({frame:7,lastFrameEvent:7});
 view.unmount();expect(slot.current).toBeNull();
});
