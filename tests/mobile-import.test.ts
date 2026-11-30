import {test} from 'node:test';import assert from 'node:assert/strict';import {promises as fs} from 'node:fs';import path from 'node:path';import {Archive} from '../src/storage';
import {repairMobileOverlay} from '../src/mobile-overlay-repair';
import {sameDeletions} from '../src/deletions';
const source=(id:string)=>({id,deviceId:'phone',capturedAt:'2026-11-24T02:00:00Z',modifiedAt:Date.parse('2026-11-24T02:00:00Z'),day:'2026-11-24',basis:'file-mtime'});
async function fixture(run:(archive:Archive)=>Promise<void>){const root=await fs.mkdtemp(path.resolve('tests/.runtime-mobile-'));try{const archive=new Archive(root);await archive.init();await run(archive);}finally{await fs.rm(root,{recursive:true,force:true});}}
async function records(archive:Archive,id:string){return Promise.all((await archive.list(id)).reverse().map(name=>archive.load(id,name)));}
test('mobile revisions retain source dates and accepted baseline, and imports remain idempotent after restart',async()=>{
 const root=await fs.mkdtemp(path.resolve('tests/.runtime-mobile-'));try{
 let archive=new Archive(root);await archive.init();await archive.save('note.md','Accepted');await archive.save('note.md','Desktop before phone');
 const source={id:'00000000-0000-4000-8000-000000000001',deviceId:'00000000-0000-4000-8000-000000000002',capturedAt:'2026-11-24T02:00:00Z',modifiedAt:Date.parse('2026-11-24T02:00:00Z'),day:'2026-11-24',basis:'file-mtime'};
 const imported=await archive.save('note.md','Phone intermediate','mobile-edit',{source});await archive.save('note.md','Final synced text');
 assert.equal(imported.baseline,'Accepted');const before=(await archive.list(imported.docId)).length;
 archive=new Archive(root);await archive.init();await archive.save('note.md','Phone intermediate','mobile-edit',{source});
 assert.equal((await archive.list(imported.docId)).length,before);assert.equal(archive.get('note.md')!.content,'Final synced text');
 const revisions=await Promise.all((await archive.list(imported.docId)).map(name=>archive.load(imported.docId,name)));assert.equal(revisions.find(r=>r.source)?.source?.day,'2026-11-24');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('late mobile history never changes live text, baseline, deletion marks or restored areas, including after restart',async()=>fixture(async archive=>{
  await archive.save('template.md','Template','creation-baseline');
  await archive.save('template.md','Template local words');
  await archive.save('template.md','Template local');
  const current=await archive.save('template.md','Template local','restore-area',{areaRestore:{id:'area',before:{from:0,to:8},after:{from:0,to:8},beforeRevisionId:'earlier',previousText:'Previous'}});
  assert.ok(current.deletions?.length);
  const imported=await archive.save(current.path,'Old unrelated phone prose','mobile-edit',{source:source('old'),historical:true});
  assert.equal(imported.historical,true);assert.equal(imported.deletions,undefined);assert.equal(archive.get(current.path),current);
  const restored=new Archive(archive.root);await restored.init();
  assert.deepEqual(restored.get(current.path),current);assert.equal((await restored.list(current.docId)).length,5);
  const again=await restored.save(current.path,'Old unrelated phone prose','mobile-edit',{source:source('old'),historical:true});
  assert.equal(again.id,current.id);assert.equal((await restored.list(current.docId)).length,5);
  await restored.save(current.path,'Template local!');
  assert.equal(restored.get(current.path)?.deletions?.some(mark=>mark.text.includes('phone')),false);
}));

test('mobile event IDs are global across a deleted and recreated filename',async()=>fixture(async archive=>{
  const original=await archive.save('Untitled.md','Old note');
  await archive.save(original.path,'Old phone snapshot','mobile-edit',{source:source('shared'),historical:true});
  await archive.save(original.path,original.content,'delete',{deleted:true});
  const current=await archive.save(original.path,'New template','creation-baseline');
  assert.notEqual(current.docId,original.docId);assert.equal(await archive.hasMobileRecord('shared'),true);
  await archive.save(current.path,'Old phone snapshot','mobile-edit',{source:source('shared'),historical:true});
  assert.equal((await archive.list(current.docId)).length,1);assert.equal(archive.get(current.path),current);
  const restored=new Archive(archive.root);await restored.init();assert.equal(await restored.hasMobileRecord('shared'),true);
  assert.equal(restored.get(current.path)?.id,current.id);
}));

test('historical-only imports remain recoverable without claiming an existing or missing note',async()=>fixture(async archive=>{
  const first=await archive.save('phone.md','Phone first','mobile-baseline',{historical:true,source:source('first')});
  const second=await archive.save('phone.md','Phone second','mobile-edit',{docId:first.docId,historical:true,source:source('second')});
  assert.equal(archive.get('phone.md'),undefined);assert.equal(archive.docs.get(first.docId)?.id,second.id);
  const restored=new Archive(archive.root);await restored.init();assert.equal(restored.get('phone.md'),undefined);
  assert.equal(restored.docs.get(first.docId)?.id,second.id);assert.equal((await restored.list(first.docId)).length,2);
  const actual=await restored.save('phone.md','Actual new template');
  assert.notEqual(actual.docId,first.docId);assert.equal(actual.baseline,actual.content);assert.equal(actual.deletions,undefined);
}));

test('verified stale mobile overlays are repaired without losing local deletions or any original snapshot',async()=>fixture(async archive=>{
  const creation=await archive.save('new.md','','creation-baseline',{baseline:''});
  await archive.save('new.md','Template local words');
  const local=await archive.save('new.md','Template local');
  // Reproduce the old importer advancing live state through a reused path.
  await archive.save('new.md','Old recorder test prose','mobile-edit',{source:source('stale')});
  await archive.save('new.md',local.content,'mobile-edit',{source:source('final')});
  const before=await records(archive,creation.docId),latest=archive.get('new.md')!;
  assert.equal(sameDeletions(latest.deletions,local.deletions),false);
  const repair=repairMobileOverlay(before,local.content);assert.ok(repair);
  assert.ok(sameDeletions(repair.deletions,local.deletions));
  const saved=await archive.save('new.md',local.content,'repair-mobile-overlay',{...repair,mobileOverlayRepaired:repair.generationId,expectedRevisionId:latest.id});
  assert.equal(saved.content,local.content);assert.equal(saved.baseline,creation.baseline);
  assert.equal(repairMobileOverlay(await records(archive,creation.docId),local.content),undefined);
  assert.deepEqual((await records(archive,creation.docId)).slice(0,-1),before);
  const restarted=new Archive(archive.root);await restarted.init();assert.equal(restarted.get('new.md')?.mobileOverlayRepaired,creation.id);
}));

test('overlay repair refuses uncertain identities, later decisions, or text that changed during review',async()=>fixture(async archive=>{
  const creation=await archive.save('new.md','Template','creation-baseline');
  await archive.save('new.md','Old recorder prose','mobile-edit',{source:source('stale')});
  await archive.save('new.md','Template');
  const revisions=await records(archive,creation.docId);
  assert.equal(repairMobileOverlay(revisions,'Edited while loading'),undefined);
  assert.equal(repairMobileOverlay(revisions.map(r=>r.kind==='creation-baseline'?{...r,kind:'edit'}:r),'Template'),undefined);
  assert.equal(repairMobileOverlay(revisions.map(r=>r.source?{...r,source:{...r.source,modifiedAt:Date.now()+10000}}:r),'Template'),undefined);
  const old=archive.get('new.md')!;await archive.save('new.md','Template!');
  await assert.rejects(archive.save('new.md','Template','repair-mobile-overlay',{deletions:[],expectedRevisionId:old.id}),/history changed/);
  assert.equal(archive.get('new.md')?.content,'Template!');
  await archive.save('new.md','Template!','accept',{baseline:'Template!'});
  assert.equal(repairMobileOverlay(await records(archive,creation.docId),'Template!'),undefined);
}));
