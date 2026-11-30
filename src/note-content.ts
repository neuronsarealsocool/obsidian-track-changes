import {paragraphs} from './paragraphs';

/** Leading YAML properties are stored in full snapshots but excluded from review. */
export function bodyStart(text:string){
  const opening=/^\uFEFF?---[\t ]*(?:\r?\n|$)/.exec(text);if(!opening)return 0;
  const closing=/^(?:---|\.\.\.)[\t ]*(?:\r?\n|$)/gm;closing.lastIndex=opening[0].length;
  const match=closing.exec(text);if(!match){const first=text.slice(opening[0].length).split(/\r?\n/).find(line=>line.trim()&&!line.trimStart().startsWith('#'));return first===undefined||/^[\t ]*[^: \t][^:\r\n]*:/.test(first)?text.length:0;}
  let end=match.index+match[0].length;
  const blank=/^[\t ]*\r?\n/;
  while(true){const line=blank.exec(text.slice(end));if(!line)break;end+=line[0].length;}
  return end;
}
export function bodyText(text:string){return text.slice(bodyStart(text));}
export function bodyParagraphs(text:string){const start=bodyStart(text);return paragraphs(text.slice(start)).map(p=>({...p,from:p.from+start,bodyTo:p.bodyTo+start,to:p.to+start}));}
