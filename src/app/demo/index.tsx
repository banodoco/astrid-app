import {createRoot} from 'react-dom/client';
import {AstridDemoSurface,type AstridDemoSurfaceProps,type DemoController} from './AstridDemoSurface.tsx';
import {applyAppTheme} from '@/shared/hooks/core/useAppTheme.ts';
import '@/index.css';
export {AstridDemoSurface} from './AstridDemoSurface.tsx';
export type {AstridDemoSurfaceProps,DemoController,DemoView,DemoFocus} from './AstridDemoSurface.tsx';
export type {DemoWorkspace} from './fixture.ts';
export {readTimelineArchive} from '@/tools/video-editor/lib/timeline-archive-reader.ts';

/** Versioned capability list for external demo launchers. */
export const contract={version:1,methods:['ready','setView','applyPatch','play','pause','seek','selectClip','focus','currentTime']} as const;

/** Importable App-owned mount entry. The caller owns a dedicated browser document,
 * pinned assets, and the external capture clock; no server-backed workspace. */
export function mountAstridDemo(container:Element,props:Omit<AstridDemoSurfaceProps,'onController'>){
 applyAppTheme((props.dark??true)?1:0,{rememberForBoot:false});
 const root=createRoot(container);let controller:DemoController|null=null;let closed=false;
 root.render(<AstridDemoSurface {...props} onController={value=>{controller=value;}}/>);
 return {
  get controller(){return controller;},
  dispose(){if(closed)return;closed=true;root.unmount();controller=null;}
 };
}
