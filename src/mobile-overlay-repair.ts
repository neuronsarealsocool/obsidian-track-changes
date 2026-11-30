import type {Revision} from './storage';
import {sameDeletions,trackDeletions} from './deletions';
import {mobileTime} from './mobile-journal';

/** Rebuild only a proven reused-path overlay, never the document's text.
 * Old phone imports must predate this note's explicit creation baseline.
 * Ambiguous baseline/area decisions are left untouched for manual review. */
export function repairMobileOverlay(records:Revision[],content:string){
  let start=-1;
  for(let i=records.length-1;i>=0;i--)if(records[i].kind==='creation-baseline'&&!records[i].source&&!records[i].historical){start=i;break;}
  if(start<0)return;
  const creation=records[start],latest=records.at(-1)!;
  if(latest.content!==content||latest.mobileOverlayRepaired===creation.id)return;
  const generation=records.slice(start),created=Date.parse(creation.time);
  if(!generation.some(r=>r.source&&!r.historical&&mobileTime(r.source)<created))return;
  if(generation.some(r=>r.areaAnchors?.length||r.areaRestore||r.baseline!==creation.baseline))return;
  let before=creation.content,marks=creation.deletions??[],imported=false;
  for(const revision of generation.slice(1)){
    if(revision.source||revision.historical){imported=true;continue;}
    const programmatic=revision.kind==='restore'||revision.kind==='reject';
    marks=imported?trackDeletions(creation.baseline,before,revision.content,programmatic?[]:marks,!programmatic).marks:revision.deletions??[];
    before=revision.content;
  }
  marks=trackDeletions(creation.baseline,before,content,marks).marks;
  if(sameDeletions(latest.deletions,marks))return;
  return {deletions:marks,generationId:creation.id};
}
