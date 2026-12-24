import {createContext} from 'react';
import type {RefObject} from 'react';
import type {PreviewHandle} from './RemotionPreview.tsx';

/** Optional recorder bridge, provided only by an opted-in demo surface. */
export type DemoPreviewSnapshot = {
 frame:number;
 lastFrameEvent:number|null;
 generation:number;
 deliveredGeneration:number;
 clips:readonly {id:string;track:string;at:number;duration:number;asset?:string}[];
};
export type DemoPreviewCapture = {
 /** The live player handle for this surface (Plan 24 LW-2 §7). The demo
  *  controller drives ready/play/pause/seek through it whether or not the
  *  recorder observation opt-in is set. */
 previewRef:RefObject<PreviewHandle>;
 observe():DemoPreviewSnapshot|null;
 flush():boolean;
};
export type DemoPreviewCaptureSlot = {current:DemoPreviewCapture|null};
export const DemoPreviewCaptureContext=createContext<DemoPreviewCaptureSlot|null>(null);
