import type { CreativeProjectDocument, ProjectDocumentSurface } from '@/sdk/context.ts';
import type { AssetProfile } from '@/tools/video-editor/data/AssetResolver.ts';
import type { ProjectObjectStorage } from '@/sdk/video/assets/projectObjects.ts';
import { InMemoryDataProvider, type InMemoryTimelineSeed } from '@/tools/video-editor/lib/browser-runtime.ts';
import { normalizeTranscriptSource, TRANSCRIPT_SCHEMA_REF } from '@/tools/video-editor/data/typed/adaptTranscript.ts';

export interface DemoWorkspace {
  id: string;
  projectName: string;
  timelineId: string;
  timelineName: string;
  seed: InMemoryTimelineSeed;
  profiles?: Readonly<Record<string, AssetProfile>>;
  documents?: readonly CreativeProjectDocument[];
}
const now='2026-01-15T12:00:00Z';
const clone=<T,>(value:T):T=>structuredClone(value);
const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};

/** Local, versioned project documents; no Runtime transport or ambient selection. */
export function createDemoDocuments(projectId:string,seeds:readonly CreativeProjectDocument[]=[]):ProjectDocumentSurface {
 const docs=new Map<string,CreativeProjectDocument>();
 for(const doc of seeds){if(doc.project_id!==projectId||docs.has(doc.document_id))throw Error('Invalid demo document scope');docs.set(doc.document_id,clone(doc));}
 const listeners=new Set<()=>void>();let sequence=0;
 const publish=(doc:CreativeProjectDocument)=>{docs.set(doc.document_id,clone(doc));for(const fn of listeners)fn();return clone(doc);};
 return {
  async list(kind,page){const all=[...docs.values()].filter(d=>d.kind===kind);const start=page?.cursor===undefined?0:Number(page.cursor);const limit=page?.limit??50;if(!Number.isInteger(start)||start<0||!Number.isInteger(limit)||limit<1)throw Error('Invalid demo page');const items=all.slice(start,start+limit);return {items:clone(items),next_cursor:start+items.length<all.length?String(start+items.length):null};},
  async get(id){const doc=docs.get(id);if(!doc)return fail(404,'Fixture document not found');return clone(doc);},
  async create(kind,content,id){const key=id??'demo-document-'+(++sequence);if(docs.has(key))return fail(409,'Fixture document exists');return publish({document_id:key,project_id:projectId,kind,content:clone(content),version:1,created_at:now,updated_at:now});},
  async update(id,content,expected){const doc=docs.get(id);if(!doc)return fail(404,'Fixture document not found');if(doc.version!==expected)return fail(409,'Fixture document version changed');return publish({...doc,content:clone(content),version:doc.version+1,updated_at:now});},
  onChange(fn){listeners.add(fn);return()=>{listeners.delete(fn);};}
 };
}

/** Immutable object bytes, with actual content identity. No object URLs or disk writes. */
export function createDemoObjects():ProjectObjectStorage {
 const objects=new Map<string,Uint8Array>();
 return {
  async ingest(input,mediaType,filename){
   const bytes=new Uint8Array(input);
   const digest='sha256:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
   objects.set(digest,bytes);return {object_id:digest,digest,media_type:mediaType,size:bytes.byteLength,...(filename?{filename}:{})};
  },
  async read(id){const bytes=objects.get(id);if(!bytes)return fail(404,'Fixture object not found');return new Uint8Array(bytes);}
 };
}

/** Reuses the actual browser provider. Timeline edits live in editor state, and
 * preference persistence is disabled, as in onboarding. */
export function createDemoProvider(workspace:DemoWorkspace){
 const profiles=clone(workspace.profiles??{});
 const seed=clone(workspace.seed);
 // Profiles are raw media evidence. The native panel reads normalized source items
 // in TimelineData, so seed the ordinary validated bundle, not the transient
 // project-transcript cache (which the real transcript host owns and refreshes).
 const words=Object.entries(profiles).flatMap(([assetId,profile])=>normalizeTranscriptSource({assetId,segments:profile.transcript?.segments??[]}));
 if(words.length&&!seed.bundle?.itemsBySchemaRef[TRANSCRIPT_SCHEMA_REF]){
  seed.bundle={schema_version:1,...seed.bundle,itemsBySchemaRef:{...seed.bundle?.itemsBySchemaRef,[TRANSCRIPT_SCHEMA_REF]:words}};
 }
 const provider=new InMemoryDataProvider({timelines:{[workspace.timelineId]:seed},resolveAssetUrl:file=>file});
 return Object.assign(provider,{
  persistenceEnabled:false as const,
  supportsDirectAssetUpload:false as const,
  documents:createDemoDocuments(workspace.id,workspace.documents),
  projectObjects:createDemoObjects(),
  loadAssetProfile:async(id:string)=>profiles[id]?clone(profiles[id]):null
 });
}
