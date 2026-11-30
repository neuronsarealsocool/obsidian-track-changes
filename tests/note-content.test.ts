import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bodyStart,bodyText} from '../src/note-content';
import {reviewAreas,deletionReviewAreas} from '../src/review-areas';
import {trackDeletions} from '../src/deletions';
import {AreaHistory,mapAreaRange} from '../src/area-history';

test('frontmatter detection handles LF, CRLF, BOM and YAML end markers',()=>{
  for(const text of ['---\nstatus: draft\n---\n\nBody.','\uFEFF---\r\nstatus: draft\r\n...\r\nBody.']){assert.equal(bodyText(text),'Body.');assert.equal(text.slice(bodyStart(text)),'Body.');}
  assert.equal(bodyText('---\nstatus: draft'),'');assert.equal(bodyStart('---\nA horizontal rule and prose.'),0);
});
test('frontmatter edits, insertion and removal create no review areas',()=>{
  const plain='Body unchanged.',a='---\nstatus: old\n---\n'+plain,b='---\nstatus: new\nextra: value\n---\n\n'+plain;
  for(const [before,after] of [[a,b],[plain,b],[a,plain]])assert.deepEqual(reviewAreas(before,after),[]);
});
test('body changes keep full-note coordinates while excluding changed metadata',()=>{
  const a='---\nstatus: old\n---\nOriginal paragraph.',b='---\nstatus: new\nextra: value\n---\nChanged paragraph.';
  const areas=reviewAreas(a,b);assert.equal(areas.length,1);assert.ok(areas[0].from>=bodyStart(b));assert.ok(areas[0].oldFrom>=bodyStart(a));assert.ok(!areas[0].removed.includes('status:'));assert.ok(!areas[0].added.includes('extra:'));
});
test('metadata deletion creates no tombstones and existing metadata marks stay hidden',()=>{
  const a='---\nstatus: old\nextra: value\n---\nBody.',b='---\nstatus: new\n---\nBody.';
  assert.deepEqual(trackDeletions(a,a,b).marks,[]);
  assert.equal(deletionReviewAreas(a,b,undefined,[{from:5,text:'old metadata'}]).areas.length,0);
});
test('body deletion marks move correctly when frontmatter changes length',()=>{
  const base='---\nstatus: old\n---\nBody.',before='---\nstatus: old\n---\nBody. Added words.',after=base;
  const first=trackDeletions(base,before,after);assert.equal(first.marks.map(m=>m.text).join(''),' Added words.');
  const changed='---\nstatus: new\nextra: value\n---\nBody.';
  const mapped=trackDeletions(base,after,changed,first.marks);assert.equal(mapped.marks[0].from,changed.length);assert.equal(mapped.marks[0].text,' Added words.');
});
test('area revision mapping skips metadata-only snapshots and never includes YAML in body previews',async()=>{
  const texts=['---\nstatus: new\nextra: value\n---\nCurrent paragraph.','---\nstatus: old\n---\nCurrent paragraph.','---\nstatus: first\n---\nOriginal paragraph.'];
  const source={get:()=>({docId:'fixture'}),list:async()=>texts.map((_,i)=>String(i)),load:async(_id:string,name:string)=>({id:name,content:texts[Number(name)],time:'2026-11-30T00:00:00Z',kind:'edit'})};
  const history=new AreaHistory(source,'note.md',texts[0],{from:bodyStart(texts[0]),to:texts[0].length});await history.older();assert.equal(history.selected.text,'Original paragraph.');assert.equal(history.entries.length,2);
  assert.match(mapAreaRange(texts[0],texts[1],{from:0,to:5}).reason!,/Frontmatter/);
});
