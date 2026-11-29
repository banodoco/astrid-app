import {createContext} from 'react';

/** Optional recorder bridge, provided only by an opted-in demo surface. */
export type DemoPreviewSnapshot = {
 frame:number;
 lastFrameEvent:number|null;
 generation:number;
 deliveredGeneration:number;
 clips:readonly {id:string;track:string;at:number;duration:number;asset?:string}[];
};
export type DemoPreviewCapture = {observe():DemoPreviewSnapshot|null;flush():boolean};
export type DemoPreviewCaptureSlot = {current:DemoPreviewCapture|null};
export const DemoPreviewCaptureContext=createContext<DemoPreviewCaptureSlot|null>(null);
