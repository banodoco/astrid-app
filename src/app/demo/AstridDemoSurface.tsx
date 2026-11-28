import {useEffect,useLayoutEffect,useMemo,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import type {AstridExtension,DataKindSourceItem} from '@astrid/editor-sdk';
import {TooltipProvider} from '@/shared/components/ui/tooltip.tsx';
import {AppFrame} from '@/app/components/AppFrame.tsx';
import {AppMainContent} from '@/app/components/AppMainContent.tsx';
import {ProjectHeaderControls} from '@/shared/components/ProjectHeaderControls.tsx';
import {ProjectTimelinePicker} from '@/shared/components/ProjectTimelineSelectors.tsx';
import {TasksPaneSurface,TasksPaneChatSlot} from '@/features/tasks/components/TasksPane/components/TasksPaneSurface.tsx';
import {TourChatPanel} from '@/tools/video-editor/components/AgentChat/TourChatPanel.tsx';
import {EditorRuntimeProvider} from '@/tools/video-editor/contexts/EditorRuntimeProvider.tsx';
import {PUBLIC_ASTRID_ELEMENT_HOST} from '@/pages/Home/astrid-public-host.tsx';
import {PUBLIC_TIMELINE_SERVICE_HOOKS} from '@/tools/video-editor/runtime/timelineHostServiceHooks.ts';
import {PUBLIC_TIMELINE_OBSERVATIONS} from '@/tools/video-editor/runtime/editorHostObservations.ts';
import {createVideoEditorEffectCatalog} from '@/tools/video-editor/lib/effect-catalog.ts';
import {createVideoEditorSequenceComponentCatalog} from '@/tools/video-editor/lib/sequence-component-catalog.ts';
import {TimelineEditorShellCore,type TimelineEditorRenderActions} from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';
import {TimelineEditorCoreBody} from '@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx';
import {useTimelineStoreApi} from '@/tools/video-editor/hooks/timelineStore.ts';
import type {VideoEditorScopedServices} from '@/tools/video-editor/browser/scopedServices.ts';
import {TourSpotlight} from '@/tools/video-editor/tour/runner/TourSpotlight.tsx';
import type {SpotlightRect} from '@/tools/video-editor/tour/runner/useSpotlightRects.ts';
import {createDemoProvider,type DemoWorkspace} from './fixture.ts';
import {normalizeTranscriptSource,TRANSCRIPT_SCHEMA_REF} from '@/tools/video-editor/data/typed/adaptTranscript.ts';

export type DemoFocus={box:SpotlightRect;opacity:number}|null;
export interface DemoView {
 panel:string|null;
 layout:'dock'|'compact';
 transcript:boolean;
 /** Transient fixture source data, keyed by the registered schema, never saved. */
 lanes?:Readonly<Record<string,readonly DataKindSourceItem[]>>;
}
export interface DemoController {
 ready():boolean;
 setView(view:DemoView):void;
 seek(seconds:number):void;
 selectClip(id:string):void;
 focus(value:DemoFocus):void;
 currentTime():number;
}
export interface AstridDemoSurfaceProps {
 workspace:DemoWorkspace;
 extensions:readonly AstridExtension[];
 onController(controller:DemoController|null):void;
 /** Optional native chat presentation; no live chat transport is mounted. */
 chat?:ReactNode|false;
}
const effects=createVideoEditorEffectCatalog();
const sequences=createVideoEditorSequenceComponentCatalog();
const noOp=()=>{};
const renderTimeline=(actions:TimelineEditorRenderActions)=><TimelineEditorCoreBody hostObservations={PUBLIC_TIMELINE_OBSERVATIONS} {...actions}/>;

/** Narrow controller over the already mounted native store. The director never owns a second editor. */
function ControlBridge({workspace,onController}:{workspace:DemoWorkspace;onController:AstridDemoSurfaceProps['onController']}){
 const store=useTimelineStoreApi();const [focus,setFocus]=useState<DemoFocus>(null);
 const words=useMemo(()=>Object.entries(workspace.profiles??{}).flatMap(([assetId,profile])=>normalizeTranscriptSource({assetId,segments:profile.transcript?.segments??[]})),[workspace]);
 useLayoutEffect(()=>{
  const schemas=new Set<string>();
  const state=()=>store.getState();
  const api:DemoController={
   ready:()=>Boolean(state().data.data&&state().playback.previewRef.current&&state().dataKindItemsHost),
   setView(view){
    const {ops,dataKindItemsHost}=state();if(!dataKindItemsHost)throw Error('Demo timeline not ready');
    ops.setRightPanelLayoutSlot('host:properties',view.layout);
    ops.setSelectedRightPanelId(view.panel);
    ops.setShowDataLanes(view.transcript||Boolean(Object.keys(view.lanes??{}).length));
    ops.setShowTranscriptLane(view.transcript);
    // The real TranscriptPanel consumes normalized source items, not raw profile segments.
    // Seed the existing transient plane once per view; the native lane assembly deduplicates the matching profile.
    dataKindItemsHost.replaceTransient(TRANSCRIPT_SCHEMA_REF,words);
    for(const schema of Object.keys(view.lanes??{})){if(schema===TRANSCRIPT_SCHEMA_REF)throw Error('Transcript fixture is owned by workspace profiles');schemas.add(schema);}
    for(const schema of schemas)dataKindItemsHost.replaceTransient(schema,view.lanes?.[schema]??[]);
   },
   seek(seconds){const player=state().playback.previewRef.current;if(!player)throw Error('Preview not ready');player.pause();player.seek(seconds);},
   selectClip(id){state().ops.selectClip(id);},
   focus:setFocus,currentTime:()=>state().playback.currentTime,
  };
  onController(api);return()=>onController(null);
 },[store,onController,words]);
 return focus&&focus.opacity>0?createPortal(<div aria-hidden style={{opacity:focus.opacity,pointerEvents:'none'}}><TourSpotlight rects={[focus.box]} clickable={null} reducedMotion animate={false}/></div>,document.body):null;
}

function Frame({workspace,chat,onController}:{workspace:DemoWorkspace;chat:AstridDemoSurfaceProps['chat'];onController:AstridDemoSurfaceProps['onController']}){
 const reserve=chat===false?'0px':'300px';
 const controls=<ProjectHeaderControls projects={[]} projectId={workspace.id} projectName={workspace.projectName} onSelectProject={noOp} selectedProject={null} pickerDisabled actionsDisabled showDialogs={false}/>;
 return <AppFrame fullEditor>
  <AppMainContent headerContent={controls} tasksPaneReserve={reserve} contentStyle={{marginRight:reserve,willChange:'margin, padding'}} isEditorRoute isFullEditorSurface navigationMode="tools" showProjectControls={false} settingsDisabled nonEditorMainClassName="" mainLabel="Astrid demonstration">
   <TimelineEditorShellCore timelineId={workspace.timelineId} isOnEditorPage showHeader={false} previewNavigationControls={<ProjectTimelinePicker projects={[]} timelines={[]} projectId={workspace.id} timelineId={workspace.timelineId} projectName={workspace.projectName} timelineName={workspace.timelineName} onSelectProject={noOp} onSelectTimeline={noOp} disabled showProjectSelector={false} showProjectLabel={false}/>} renderTimeline={renderTimeline}/>
  </AppMainContent>
  {chat!==false&&<div style={{position:'fixed',top:0,bottom:0,right:0,width:reserve,zIndex:40}}><TasksPaneSurface role="complementary" aria-label="Task and chat pane"><TasksPaneChatSlot>{chat??<TourChatPanel/>}</TasksPaneChatSlot></TasksPaneSurface></div>}
  <ControlBridge workspace={workspace} onController={onController}/>
 </AppFrame>;
}

/** Full App chrome using the same composition as BrowserTourEditor, but no tour
 * state machine, auth, Runtime discovery or live services. Single isolated document. */
export function AstridDemoSurface(props:AstridDemoSurfaceProps){
 const [workspace]=useState(()=>structuredClone(props.workspace));
 const [provider]=useState(()=>createDemoProvider(workspace));
 const [queryClient]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false}}}));
 const [extensions]=useState(()=>[...props.extensions]);
 const services=useMemo<VideoEditorScopedServices>(()=>({
  contract:'astrid.video-editor.scoped-services.v1',
  scope:{instanceId:'demo:'+workspace.id,projectId:workspace.id,timelineId:workspace.timelineId},
  shots:{shots:[],isLoading:false,error:null,refetchShots:noOp},
  mediaLightbox:{Lightbox:()=>null,loadGenerationForLightbox:async()=>null},
  agentChat:{registerTimeline:noOp,unregisterTimeline:noOp},
  toast:{error:message=>{console.error(message);return '';},warning:()=>'',success:()=>'',info:()=>''},
  telemetry:{log:noOp,warn:noOp,error:noOp},
  timelineServices:PUBLIC_TIMELINE_SERVICE_HOOKS,
 }),[workspace]);
 useEffect(()=>()=>queryClient.clear(),[queryClient]);
 return <QueryClientProvider client={queryClient}><TooltipProvider><MemoryRouter initialEntries={['/tools/video-editor']}>
  <EditorRuntimeProvider astridElementHost={PUBLIC_ASTRID_ELEMENT_HOST} hostServices={services} dataProvider={provider} timelineId={workspace.timelineId} timelineName={workspace.timelineName} effectCatalog={effects} sequenceComponentCatalog={sequences} timelineServices={PUBLIC_TIMELINE_SERVICE_HOOKS} runtime={{assetResolver:provider,exporter:null,hostContext:{projectId:workspace.id}}} extensions={extensions} extensionStateRepository={null} enableMutationServices enableLiveServices={false} enableRenderExport={false} timelineOverlaysEnabled>
   <Frame workspace={workspace} chat={props.chat} onController={props.onController}/>
  </EditorRuntimeProvider>
 </MemoryRouter></TooltipProvider></QueryClientProvider>;
}
