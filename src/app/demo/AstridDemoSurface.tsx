import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import type {AstridExtension,DataKindSourceItem,TimelinePatch} from '@astrid/editor-sdk';
import {Button} from '@/shared/components/ui/button.tsx';
import {TooltipProvider} from '@/shared/components/ui/tooltip.tsx';
import {applyAppTheme} from '@/shared/hooks/core/useAppTheme.ts';
import {AppFrame} from '@/app/components/AppFrame.tsx';
import {AppMainContent} from '@/app/components/AppMainContent.tsx';
import {ProjectHeaderControls} from '@/shared/components/ProjectHeaderControls.tsx';
import {ProjectTimelinePicker} from '@/shared/components/ProjectTimelineSelectors.tsx';
import {TasksPaneSurface,TasksPaneChatSlot} from '@/features/tasks/components/TasksPane/components/TasksPaneSurface.tsx';
import {IdleChatPanel} from '@/tools/video-editor/components/AgentChat/TourChatPanel.tsx';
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
import {TRANSCRIPT_SCHEMA_REF} from '@/tools/video-editor/data/typed/adaptTranscript.ts';
import {DemoPreviewCaptureContext,type DemoPreviewCaptureSlot,type DemoPreviewSnapshot} from '@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts';

export type DemoFocus={box:SpotlightRect;opacity:number}|null;
export interface DemoView {
 panel:string|null;
 layout:'dock'|'compact';
 transcript:boolean;
 /** Transient fixture source data, keyed by the registered schema, never saved. */
 lanes?:Readonly<Record<string,readonly DataKindSourceItem[]>>;
}
export type DemoPatchAudit={id:string;outcome:'applied'|'duplicate'|'conflict'|'failed';error?:string};
export interface DemoController {
 ready():boolean;
 setView(view:DemoView):void;
 applyPatch(id:string,patch:TimelinePatch):DemoPatchAudit|void;
 /** Present only with explicit demo patch auditing. */
 readPatchAudit?():readonly DemoPatchAudit[];
 play():void;
 pause():void;
 seek(seconds:number):void;
 selectClip(id:string):void;
 focus(value:DemoFocus):void;
 currentTime():number;
 /** Present only when demo capture observation was explicitly enabled. */
 observePreview?():DemoPreviewSnapshot|null;
 flushPreview?():boolean;
}
export interface AstridDemoSurfaceProps {
 workspace:DemoWorkspace;
 extensions:readonly AstridExtension[];
 onController(controller:DemoController|null):void;
 /** Optional native chat presentation; no live chat transport is mounted. */
 chat?:ReactNode|false;
 /** Show a header control for the chat pane. Pass chat:false to start hidden. */
 chatToggle?:boolean;
 /** Initial theme. Dark is the default for demos. */
 dark?:boolean;
 /** Show a header control for switching between light and dark. */
 themeToggle?:boolean;
 /** Recorder-only preview observation and paused delivery flush; default off. */
 captureObservation?:boolean;
 /** Recorder-only patch outcomes; default off. */
 patchAudit?:boolean;
}
const effects=createVideoEditorEffectCatalog();
const sequences=createVideoEditorSequenceComponentCatalog();
const noOp=()=>{};
const CHAT_PANE_WIDTH='300px';
const renderTimeline=(actions:TimelineEditorRenderActions)=><TimelineEditorCoreBody hostObservations={PUBLIC_TIMELINE_OBSERVATIONS} {...actions}/>;

/** Narrow controller over the already mounted native store. The director never owns a second editor. */
function ControlBridge({onController,capture,captureObservation,patchAudit}:{onController:AstridDemoSurfaceProps['onController'];capture:DemoPreviewCaptureSlot;captureObservation:boolean;patchAudit:boolean}){
 const store=useTimelineStoreApi();const [focus,setFocus]=useState<DemoFocus>(null);
 const patches=useRef(new Map<string,string>());const audit=useRef<DemoPatchAudit[]>([]);const schemas=useRef(new Set<string>());
 useLayoutEffect(()=>{
  const state=()=>store.getState();
  const api:DemoController={
   ready:()=>Boolean(state().data.data&&capture.current?.previewRef.current&&state().dataKindItemsHost&&state().timelineOps),
   setView(view){
    const {ops,dataKindItemsHost}=state();if(!dataKindItemsHost)throw Error('Demo timeline not ready');
    ops.setRightPanelLayoutSlot('host:properties',view.layout);
    ops.setSelectedRightPanelId(view.panel);
    ops.setShowDataLanes(view.transcript||Boolean(Object.keys(view.lanes??{}).length));
    ops.setShowTranscriptLane(view.transcript);
    for(const schema of Object.keys(view.lanes??{})){if(schema===TRANSCRIPT_SCHEMA_REF)throw Error('Transcript fixture is owned by workspace profiles');schemas.current.add(schema);}
    for(const schema of schemas.current)dataKindItemsHost.replaceTransient(schema,view.lanes?.[schema]??[]);
   },
   applyPatch(id,patch){
    const record=(outcome:DemoPatchAudit['outcome'],error?:unknown)=>{if(!patchAudit)return;const item:DemoPatchAudit={id,outcome,...(error===undefined?{}:{error:error instanceof Error?error.message:String(error)})};audit.current.push(item);return {...item};};
    let conflictRecorded=false;
    try{
     if(typeof id!=='string'||!id)throw Error('Patch id must be non-empty');
     const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
     const signature=JSON.stringify(canonical(patch));
     const previous=patches.current.get(id);
     if(previous!==undefined){if(previous!==signature){const error=Error(`Conflicting patch id: ${id}`);record('conflict',error);conflictRecorded=true;throw error;}return record('duplicate');}
     const ops=state().timelineOps;if(!ops)throw Error('Demo timeline not ready');const validation=ops.validate(patch);
     if(!validation.valid)throw Error(`Invalid patch: ${validation.diagnostics.map(d=>d.message).join('; ')}`);
     const preview=ops.preview(patch);
     const errors=preview.diagnostics.filter(d=>d.severity==='error'||d.code==='timeline-patch/asset-not-implemented');
     if(!preview.fullyPreviewable||errors.length)throw Error(`Patch cannot be applied: ${preview.diagnostics.map(d=>d.message).join('; ')}`);
     ops.apply(patch);patches.current.set(id,signature);return record('applied');
    }catch(error){if(!conflictRecorded)record('failed',error);throw error;}
   },
   ...(patchAudit?{readPatchAudit:()=>audit.current.map(item=>({...item}))}:{}),
   play(){const player=capture.current?.previewRef.current;if(!player)throw Error('Preview not ready');player.play();},
   pause(){const player=capture.current?.previewRef.current;if(!player)throw Error('Preview not ready');player.pause();},
   seek(seconds){
    const {ops}=state();
    const player=capture.current?.previewRef.current;
    if(!player)throw Error('Preview not ready');
    player.pause();
    // A directed seek moves the editor playhead immediately, like a timeline click.
    ops.onClickTimeArea(seconds);
   },
   selectClip(id){state().ops.selectClip(id);},
   focus:setFocus,currentTime:()=>state().playback.currentTime,
   ...(captureObservation?{observePreview:()=>capture.current?.observe()??null,flushPreview:()=>capture.current?.flush()??false}:{}),
  };
  onController(api);return()=>onController(null);
 },[store,onController,capture,captureObservation,patchAudit]);
 return focus&&focus.opacity>0?createPortal(<div aria-hidden style={{opacity:focus.opacity,pointerEvents:'none'}}><TourSpotlight rects={[focus.box]} clickable={null} reducedMotion animate={false}/></div>,document.body):null;
}

function Frame({workspace,chat,chatToggle,dark=true,themeToggle,onController,capture,captureObservation,patchAudit}:Pick<AstridDemoSurfaceProps,'workspace'|'chat'|'chatToggle'|'dark'|'themeToggle'|'onController'>&{capture:DemoPreviewCaptureSlot;captureObservation:boolean;patchAudit:boolean}){
 const chatId=useId();
 const [chatOpen,setChatOpen]=useState(chat!==false);
 const [darkMode,setDarkMode]=useState(dark);
 useLayoutEffect(()=>applyAppTheme(darkMode?1:0,{rememberForBoot:false}),[darkMode]);
 const showChat=chatToggle?chatOpen:chat!==false;
 const reserve=showChat?CHAT_PANE_WIDTH:'0px';
 const chatContent=(chat===false?undefined:chat)??<IdleChatPanel/>;
 const controls=<>
  <ProjectHeaderControls projects={[]} projectId={workspace.id} projectName={workspace.projectName} onSelectProject={noOp} selectedProject={null} pickerDisabled actionsDisabled showDialogs={false}/>
  {(themeToggle||chatToggle)&&<div className="ml-auto flex shrink-0 items-center gap-1">
   {themeToggle&&<Button type="button" variant="ghost" size="sm" onClick={()=>setDarkMode(current=>!current)}>
    {darkMode?'Light mode':'Dark mode'}
   </Button>}
   {chatToggle&&<Button type="button" variant="ghost" size="sm" aria-expanded={showChat} aria-controls={chatId} onClick={()=>setChatOpen(open=>!open)}>
    {showChat?'Hide chat':'Show chat'}
   </Button>}
  </div>}
 </>;
 return <AppFrame fullEditor fixedSkyHour={darkMode?0:12}>
  <AppMainContent headerContent={controls} tasksPaneReserve={reserve} contentStyle={{marginRight:reserve,willChange:'margin, padding'}} isEditorRoute isFullEditorSurface navigationMode="tools" showProjectControls={false} settingsDisabled nonEditorMainClassName="" mainLabel="Astrid demonstration">
   <TimelineEditorShellCore timelineId={workspace.timelineId} isOnEditorPage showHeader={false} previewNavigationControls={<ProjectTimelinePicker projects={[]} timelines={[]} projectId={workspace.id} timelineId={workspace.timelineId} projectName={workspace.projectName} timelineName={workspace.timelineName} onSelectProject={noOp} onSelectTimeline={noOp} disabled showProjectSelector={false} showProjectLabel={false}/>} renderTimeline={renderTimeline}/>
  </AppMainContent>
  {(chatToggle||showChat)&&<div hidden={!showChat} className="pointer-events-none fixed inset-y-0 right-0 z-40 p-3" style={{width:CHAT_PANE_WIDTH}}>
   <TasksPaneSurface id={chatId} role="complementary" aria-label="Task and chat pane" className="overflow-hidden rounded-lg border border-sidebar-border">
    <TasksPaneChatSlot>{chatContent}</TasksPaneChatSlot>
   </TasksPaneSurface>
  </div>}
  <ControlBridge onController={onController} capture={capture} captureObservation={captureObservation} patchAudit={patchAudit}/>
 </AppFrame>;
}

/** Full App chrome using the same composition as BrowserTourEditor, but no tour
 * state machine, auth, Runtime discovery or live services. Single isolated document. */
export function AstridDemoSurface(props:AstridDemoSurfaceProps){
 const [workspace]=useState(()=>structuredClone(props.workspace));
 const [provider]=useState(()=>createDemoProvider(workspace));
 const [queryClient]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false}}}));
 const [extensions]=useState(()=>[...props.extensions]);
 const [captureSlot]=useState<DemoPreviewCaptureSlot>(()=>({current:null}));
 // Always constructed: the controller's ready/play/pause/seek read the live
 // player through it. Only the recorder observation/flush methods are gated on
 // the opt-in (Plan 24 LW-2 §7).
 const captureObservation=props.captureObservation===true;const capture=captureSlot;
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
   <DemoPreviewCaptureContext.Provider value={capture}><Frame workspace={workspace} chat={props.chat} chatToggle={props.chatToggle} dark={props.dark} themeToggle={props.themeToggle} onController={props.onController} capture={capture} captureObservation={captureObservation} patchAudit={props.patchAudit===true}/></DemoPreviewCaptureContext.Provider>
  </EditorRuntimeProvider>
 </MemoryRouter></TooltipProvider></QueryClientProvider>;
}
