import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import path from 'node:path';
import {buildSync} from 'esbuild';
import {promises as fs} from 'node:fs';
import {Archive} from '../src/storage';

function fixture(){
  const commands=new Map<string,any>();let saved:any={};
  const timers=new Map<number,()=>void>();let nextTimer=0,layoutReady=()=>{};
  const notices:string[]=[];let initialized=0,registered=0,refreshed=0,dispatched=0;
  let finishInit:()=>void=()=>{};
  const waitForInit=new Promise<void>(resolve=>{finishInit=resolve;});
  const archive={root:path.resolve('tests/.runtime/startup'),docs:new Map(),init:()=>{initialized++;return waitForInit;},idle:async()=>{},get:()=>undefined};
  const leaves:{view:unknown}[]=[{view:{getViewType:()=> 'track-changes-review'}},{view:{requestRefresh:()=>refreshed++}}];
  const markdown=[{view:{}},{view:{editor:{cm:{dispatch:()=>dispatched++}}}}];
  const status={setText:()=>{},setAttribute:()=>{}};
  class FileSystemAdapter{getBasePath(){return path.resolve('tests/.runtime/vault');}}
  class Plugin{
    app={vault:{adapter:new FileSystemAdapter(),on:()=>({}),getMarkdownFiles:()=>[]},workspace:{
      onLayoutReady:(callback:()=>void)=>{layoutReady=callback;},on:()=>({}),getLeavesOfType:(type:string)=>type==='markdown'?markdown:leaves}};
    async loadData(){return saved;}async saveData(data:any){saved=structuredClone(data);}
    registerView(){registered++;}addSettingTab(){}addRibbonIcon(){}addCommand(command:any){commands.set(command.id,command);}addStatusBarItem(){return status;}
    registerEvent(){}registerEditorExtension(){}registerInterval(){}registerDomEvent(){}
  }
  const obsidian={Plugin,FileSystemAdapter,ItemView:class{},Modal:class{},PluginSettingTab:class{},Notice:class{constructor(text:string){notices.push(text);}}};
  const require=createRequire(import.meta.url),module={exports:{} as any};
  const code=buildSync({entryPoints:['src/main.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian','@codemirror/state','@codemirror/view']}).outputFiles[0].text;
  runInNewContext(code,{module,exports:module.exports,require:(name:string)=>name==='obsidian'?obsidian:require(name),console,process,Buffer,
    window:{setTimeout:(fn:()=>void)=>{const id=++nextTimer;timers.set(id,fn);return id;},clearTimeout:(id:number)=>timers.delete(id),setInterval:()=>1},
    setTimeout,clearTimeout,Symbol,Map});
  const instance=new module.exports.default();
  const start=async()=>{await instance.onload();instance.archive=archive;};
  return {instance,start,timers,commands,saved:()=>saved,layoutReady:()=>layoutReady(),finishInit,notices,counts:()=>({initialized,registered,refreshed,dispatched})};
}

test('restored deferred sidebar and Markdown views do not throw while refreshing',()=>{
  const f=fixture();f.instance.refreshViews();f.instance.refreshEditors();
  assert.equal(f.counts().refreshed,1);assert.equal(f.counts().dispatched,1);
});

test('onload registers the review view and returns before layout or archive initialization',async()=>{
  const f=fixture();await f.start();
  assert.equal(f.counts().registered,1);assert.equal(f.counts().initialized,0);assert.equal(f.instance.ready,false);
  f.layoutReady();assert.equal(f.counts().initialized,0);
  const timer=f.timers.values().next().value!;timer();await Promise.resolve();
  assert.equal(f.counts().initialized,1);assert.equal(f.instance.ready,false);
  f.finishInit();await f.instance.startup;
  assert.equal(f.instance.ready,true);assert.equal(f.notices.length,0);
});

test('unloading before layout prevents delayed startup',async()=>{
  const f=fixture();await f.start();f.instance.onunload();f.layoutReady();
  assert.equal(f.timers.size,0);assert.equal(f.counts().initialized,0);
});

test('unloading during archive initialization waits for initialization without registering tracking',async()=>{
  const f=fixture();await f.start();f.layoutReady();f.timers.values().next().value!();await Promise.resolve();
  f.instance.onunload();f.finishInit();await f.instance.startup;
  assert.equal(f.instance.ready,false);assert.equal(f.counts().refreshed,0);
});

test('palette commands independently persist deletion visibility, colors and the clean view for printing',async()=>{
  const f=fixture();await f.start();const command=f.commands.get('toggle-red-deletions');
  assert.equal(command.name,'Toggle red for deletions');assert.equal(f.instance.settings.redDeletions,false);
  command.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.redDeletions,true);assert.equal(f.saved().redDeletions,true);assert.equal(f.instance.settings.highlights,true);
  command.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.redDeletions,false);assert.equal(f.saved().redDeletions,false);
  const green=f.commands.get('toggle-green-additions');assert.equal(green.name,'Toggle green for additions');assert.equal(f.instance.settings.greenAdditions,true);
  green.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.greenAdditions,false);assert.equal(f.saved().greenAdditions,false);assert.equal(f.instance.settings.highlights,true);assert.equal(f.instance.settings.redDeletions,false);
  const clean=f.commands.get('toggle-highlights');assert.equal(clean.name,'Toggle all changes (clean view for printing)');
  clean.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.highlights,false);assert.equal(f.saved().highlights,false);assert.equal(f.instance.settings.redDeletions,false);
  clean.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.highlights,true);assert.equal(f.saved().highlights,true);assert.equal(f.instance.settings.greenAdditions,false);
  green.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.greenAdditions,true);assert.equal(f.saved().greenAdditions,true);
  const deleted=f.commands.get('toggle-deleted-text');assert.equal(deleted.name,'Toggle deleted text');assert.equal(f.instance.settings.showDeletedText,true);
  deleted.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.showDeletedText,false);assert.equal(f.saved().showDeletedText,false);assert.equal(f.instance.settings.greenAdditions,true);assert.equal(f.instance.settings.highlights,true);assert.equal(f.instance.settings.redDeletions,false);
  clean.callback();await f.instance.settingsQueue;clean.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.showDeletedText,false);assert.equal(f.instance.settings.greenAdditions,true);
  deleted.callback();await f.instance.settingsQueue;
  assert.equal(f.instance.settings.showDeletedText,true);assert.equal(f.saved().showDeletedText,true);
});

test('concurrent appearance and folder settings updates preserve both values',async()=>{
  const f=fixture();await f.start();
  await Promise.all([f.instance.setRedDeletions(true),f.instance.updateSettings({archiveDirectory:'D:\\History'})]);
  assert.equal(f.saved().redDeletions,true);assert.equal(f.saved().archiveDirectory,'D:\\History');
});

test('startup lets a newly created unarchived note finish its initial template before seeding',async()=>{
  const f=fixture();await f.start();f.instance.ready=true;
  f.instance.app.vault.getMarkdownFiles=()=>[{path:'new-template.md',extension:'md',stat:{ctime:Date.now()}}];
  await f.instance.seed();assert.equal(f.instance.isCreating('new-template.md'),true);
});

test('mobile importer defers templates and archives old phone versions without replaying live deletions',async()=>{
  const root=await fs.mkdtemp(path.resolve('tests/.runtime/mobile-import-'));
  try{
    const f=fixture(),p=f.instance;await f.start();p.archive=new Archive(root);await p.archive.init();p.ready=true;
    p.app.vault.adapter.exists=async()=>true;p.seed=async()=>{};
    const current=await p.archive.save('template.md','Current template','creation-baseline');
    const record={schema:1,id:'phone-event',deviceId:'phone',path:'template.md',kind:'edit',content:'Old unrelated writing',previousContent:'Even older writing',capturedAt:'2026-11-24T00:00:00Z',modifiedAt:Date.parse('2026-11-24T00:00:00Z'),day:'2026-11-24',offsetMinutes:0,basis:'file-mtime'};
    p.mobileReader={readAll:async()=>[record]};p.creations.set(record.path,{});
    await p.importMobile();assert.equal((await p.archive.list(current.docId)).length,1);
    p.creations.delete(record.path);await p.importMobile();
    assert.equal(p.archive.get(record.path),current);assert.equal((await p.archive.list(current.docId)).length,2);
    const imported=await p.archive.load(current.docId,(await p.archive.list(current.docId))[0]);
    assert.equal(imported.historical,true);assert.equal(imported.content,record.content);assert.equal(imported.deletions,undefined);
    await p.importMobile();assert.equal((await p.archive.list(current.docId)).length,2);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
