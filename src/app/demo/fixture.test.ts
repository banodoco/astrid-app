import {describe,it,expect} from 'vitest';
import {createDemoDocuments,createDemoObjects,createDemoProvider} from './fixture.ts';
import {TRANSCRIPT_SCHEMA_REF} from '@/tools/video-editor/data/typed/adaptTranscript.ts';
describe('isolated demo fixture services',()=>{
 it('seeds canonical transcript items rather than the host-owned transient projection',async()=>{
  const p=createDemoProvider({id:'p',projectName:'P',timelineId:'t',timelineName:'T',seed:{config:{output:{resolution:'1280x720',fps:24,file:'demo.mp4'},tracks:[],clips:[]}},profiles:{film:{transcript:{segments:[{start:0,end:2,text:'Native words'}]}}}});
  const loaded=await p.loadTimeline('t');
  const items=loaded.bundle?.itemsBySchemaRef[TRANSCRIPT_SCHEMA_REF];
  expect(items).toHaveLength(1);
  expect(items?.[0]).toMatchObject({sourceArtifactRef:{assetId:'film'},payload:{text:'Native words'}});
  expect(p.persistenceEnabled).toBe(false);
 });
 it('keeps independent document scopes and checks version conflicts',async()=>{
  const a=createDemoDocuments('a'),b=createDemoDocuments('b');
  let calls=0;const stop=a.onChange(()=>calls++);
  const d=await a.create('world',{v:1},'shared');
  expect(d.version).toBe(1);expect(d.project_id).toBe('a');
  await expect(b.get('shared')).rejects.toMatchObject({status:404});
  await expect(a.update('shared',{v:2},0)).rejects.toMatchObject({status:409});
  expect((await a.update('shared',{v:2},1)).version).toBe(2);
  expect(calls).toBe(2);stop();expect((await a.list('world')).items).toHaveLength(1);
 });
 it('uses real immutable content identity and returns defensive copies',async()=>{
  const a=createDemoObjects(),b=createDemoObjects(),bytes=Uint8Array.of(1,2,3);
  const d=await a.ingest(bytes,'application/octet-stream');bytes[0]=9;
  expect(d.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(d.object_id).toBe(d.digest);expect(await a.read(d.object_id)).toEqual(Uint8Array.of(1,2,3));
  const read=await a.read(d.object_id);read[0]=8;
  expect(await a.read(d.object_id)).toEqual(Uint8Array.of(1,2,3));
  await expect(b.read(d.object_id)).rejects.toMatchObject({status:404});
 });
});
