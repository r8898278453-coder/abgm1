import {governedFactGroups,type KnowledgeFact} from '../shared/knowledgeFacts';
import crypto from 'node:crypto';
const ignored=new Set('what which when where who how are the is a an of for and to in do does can i we you your our kya hai he ka ki ke ko se me mein aur please batao tell about'.split(' '));
const termAliases:Record<string,string>={pricing:'price',prices:'price',cost:'price',costs:'price',rates:'price',rate:'price',fee:'price',fees:'price',quote:'price',quotation:'price',keemat:'price',kimat:'price',daam:'price',kitna:'price',kitne:'price',charge:'price',charges:'price','कीमत':'price','क़ीमत':'price','दाम':'price','शुल्क':'price','कितना':'price','कितने':'price','भाव':'price',yearly:'annual',annually:'annual','वार्षिक':'annual'};
const tokens=(value:string)=>new Set((value.toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu)||[]).filter(word=>!ignored.has(word)).map(word=>termAliases[word]||word));
/** One lexical pricing vocabulary for retrieval and all draft consumers. */
export const knowledgePricingIntent=(value:string)=>tokens(value).has('price');
export const knowledgePricingKey=(key:string)=>knowledgePricingIntent(key.replace(/[._-]/g,' '));
/** Preserve an exact source substring around the first answer-side query match. */
function matchingExcerpt(text:string,terms:Set<string>){
 let offset=0;
 for(const match of text.matchAll(/[\p{L}\p{M}\p{N}]{2,}/gu))if(terms.has(termAliases[match[0].toLocaleLowerCase()]||match[0].toLocaleLowerCase())){offset=match.index!;break;}
 let start=Math.max(0,offset-200);
 // Do not split a UTF-16 surrogate pair at either quote boundary.
 if(start>0&&/[\uDC00-\uDFFF]/.test(text[start]))start--;
 let end=Math.min(text.length,start+1200);
 if(end<text.length&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
 return {excerpt:text.slice(start,end),excerptStart:start,excerptEnd:end};
}
/** Full governed match set for downstream draft validation. The public search
 * projection remains bounded to five citations, but that display limit is not an authority limit. */
export function matchingGovernedFactGroups(query:string,facts:KnowledgeFact[]){
 const terms=tokens(query);
 return governedFactGroups(facts).filter(group=>[...terms].some(term=>tokens(group.key.replace(/[._-]/g,' ')).has(term)||facts.some(fact=>fact.key===group.key&&tokens(fact.value).has(term))));
}
/** Extractive search only: quotes are stored text, never model-authored assertions. */
function retrieveKnowledgeInternal(company:string,query:string,profile:any,version:string,sources:{rows:any[];truncated:boolean},facts:KnowledgeFact[]=[]){
 const terms=tokens(query),candidates:any[]=[];
 const add=(title:string,text:string,citation:any,searchText=text)=>{if(typeof text!=='string'||!text.trim())return;const words=tokens(searchText),score=[...terms].filter(term=>words.has(term)).length;if(score)candidates.push({score,title,...matchingExcerpt(text,terms),...citation});};
 if(facts.some(fact=>fact.companyId!==company))throw new Error('KNOWLEDGE_FACT_SCOPE_MISMATCH');
 const matching=matchingGovernedFactGroups(query,facts);
 if(matching.some(group=>group.conflict))return{success:true,companyId:company,status:'CONFLICT_REVIEW_REQUIRED',mode:'GOVERNED_FACTS',isGrounded:false,answer:'Conflicting saved facts need review before this question can be answered.',citations:[],profileVersion:version,sourceWindowTruncated:sources.truncated,faqWindowTruncated:false};
 const governed=matching.flatMap(group=>group.approved);
 if(governed.length){const citations=governed.slice(0,5).map((fact,index)=>({label:'S'+(index+1),title:fact.key,type:fact.origin==='MANUAL'?'APPROVED_MANUAL_FACT':'APPROVED_SOURCE_FACT',sourceId:fact.sourceId||fact.id,sourceVersion:fact.sourceVersion||fact.version,factId:fact.id,factVersion:fact.version,chunkIndex:fact.chunkIndex,page:fact.page,excerpt:fact.value,excerptStart:fact.excerptStart,excerptEnd:fact.excerptEnd,contentSha:fact.contentSha}));return{success:true,companyId:company,status:'MATCHES',mode:'GOVERNED_FACTS',isGrounded:true,answer:citations.map(row=>`[${row.label}] ${row.excerpt}`).join('\n\n'),citations,profileVersion:version,sourceWindowTruncated:sources.truncated,faqWindowTruncated:false};}
 if(matching.length)return{success:true,companyId:company,status:'FACT_APPROVAL_REQUIRED',mode:'GOVERNED_FACTS',isGrounded:false,answer:'No eligible approved fact is available for this question. Review the saved fact candidates.',citations:[],profileVersion:version,sourceWindowTruncated:sources.truncated,faqWindowTruncated:false};
 const savedFaqs=Array.isArray(profile?.knowledge_base?.faqs)?profile.knowledge_base.faqs:[],faqs=savedFaqs.slice(0,200);
 for(const faq of faqs)if(typeof faq.question==='string'&&typeof faq.answer==='string')add(faq.question.slice(0,1000),faq.answer.slice(0,12000),{type:'SAVED_FAQ',sourceId:typeof faq.id==='string'?faq.id:'faq_'+crypto.createHash('sha256').update(faq.question+'\0'+faq.answer).digest('hex').slice(0,24),sourceVersion:version,page:null,contentSha:crypto.createHash('sha256').update(faq.question+'\0'+faq.answer).digest('hex')},faq.question.slice(0,1000)+' '+faq.answer.slice(0,12000));
 for(const source of sources.rows)for(const chunk of Array.isArray(source.chunks)?source.chunks.slice(0,500):[])if(typeof chunk.text==='string')add(source.filename,chunk.text,{type:'APPROVED_SOURCE',sourceUrl:source.source_url||null,fetchedAtMs:source.fetched_at_ms==null?null:Number(source.fetched_at_ms),sourceId:source.id,sourceVersion:source.revision,contentSha:source.content_sha,page:chunk.page,chunkIndex:chunk.index});
 const citations=candidates.sort((a,b)=>b.score-a.score||a.sourceId.localeCompare(b.sourceId)).slice(0,5).map(({score,...row},index)=>({...row,label:'S'+(index+1)}));
 return {success:true,companyId:company,status:citations.length?'MATCHES':'NO_MATCH',mode:'EXTRACTIVE_SAVED_SOURCES',isGrounded:citations.length>0,answer:citations.length?citations.map(row=>`[${row.label}] ${row.excerpt}`).join('\n\n'):'No matching saved source was found. Add or approve source text, or refine the search.',citations,profileVersion:version,sourceWindowTruncated:sources.truncated,faqWindowTruncated:savedFaqs.length>200};
}

/** No model or answer cache is involved; fingerprints bind any downstream cache to scope and revisions. */
export function retrieveKnowledge(company:string,query:string,profile:any,version:string,sources:{rows:any[];truncated:boolean},facts:KnowledgeFact[]=[]){
 const result=retrieveKnowledgeInternal(company,query,profile,version,sources,facts);const fingerprint=crypto.createHash('sha256').update(JSON.stringify({company,query:query.trim().toLocaleLowerCase(),profileVersion:version,sources:sources.rows.map(s=>({id:s.id,version:s.revision,hash:s.content_sha})),facts:facts.map(f=>({id:f.id,version:f.version,eligible:f.eligible,status:f.status,sourceVersion:f.sourceVersion}))})).digest('hex');return{...result,retrieval:{fingerprint,companyId:company,profileVersion:version,modelCalls:0,mode:'EXTRACTIVE_NO_MODEL'}};
}
