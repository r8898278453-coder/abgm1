import {validateProspectConversionView} from '../shared/prospectConversionReportView';
import {conversionDay} from './prospectConversionReportPolicy';

/** Explicit, exact client + existing destination binding opt-in; never accept a wildcard. */
export function conversionDigestBinding(config:unknown,company:string):string|null{
 if(typeof config!=='string'||!config||config.length>13000||!/^[A-Za-z0-9_-]{1,64}$/.test(company))return null;
 const entries=config.split(',');if(entries.length>100)return null;
 const map=new Map<string,string>();
 for(const entry of entries){const m=/^([A-Za-z0-9_-]{1,64})=([a-f0-9]{64})$/.exec(entry);if(!m||map.has(m[1]))return null;map.set(m[1],m[2]);}
 return map.get(company)??null;
}
export function conversionDigestDate(dueAt:number):string{
 if(!Number.isSafeInteger(dueAt)||dueAt<86400000||dueAt>8640000000000000-19800000)throw Error('CONVERSION_DIGEST_DUE_INVALID');
 const date=new Date(dueAt-86400000+19800000).toISOString().slice(0,10);conversionDay(date);return date;
}
export function unavailableConversionDigest(date:string){conversionDay(date);return `Discovery and conversion — ${date} IST: unavailable. See private dashboard.`;}
/** No raw company names, addresses, IDs or arbitrary reasons leave the private dashboard. */
export function formatConversionDigest(raw:unknown,company:string,date:string):string{
 const v=validateProspectConversionView(raw,company,date);if(!v.dayComplete)throw Error('CONVERSION_DIGEST_DAY_OPEN');
 const a=v.activity;
 const reasons=[...a.recordedStopAndBlockReasons].filter(r=>r.count>0).sort((x,y)=>y.count-x.count||x.reason.localeCompare(y.reason));
 const top=reasons.slice(0,3).map(r=>`${r.reason.replaceAll('_',' ')}: ${r.count}`).join('; ');
 const review=v.currentReview.status==='AVAILABLE'?String(v.currentReview.distinctContactsReadyForReview):'unavailable';
 return `Discovery and conversion — ${date} IST (recorded activity):\nDeclared company names: ${a.distinctDeclaredCompanyNames}; observations: ${a.observationsRecorded}; declared interest: ${a.declaredInterestObservations}.\nDistinct contacts enrolled for review: ${a.distinctContactsEnrolledForReview}. Current review-ready contacts: ${review} (not send eligibility).\nClient-wide linked email replies: ${a.verifiedEmailReplyMessages}; opt-outs: ${a.emailOptOutMessages}; booking confirmation revisions: ${a.bookingConfirmationRevisions}; cancellations: ${a.bookingCancellationRevisions}.\nDistinct primary records transitioned to won: ${a.primaryRecordsTransitionedWon}; additional deals saved as won: ${a.additionalDealRecordsSavedWon}.\nDiscovery jobs (queued/succeeded/failed/paused/cancelled): ${a.discoveryJobsQueued}/${a.discoveryJobsSucceeded}/${a.discoveryJobsFailed}/${a.discoveryJobsPaused}/${a.discoveryJobsCancelled}.\nRecorded stop/block reasons: ${top||'none recorded'}${reasons.length>3?'; more in dashboard':''}.\nNot established: outreach-eligible contacts, source-attributed conversions, verified revenue. Counts can overlap.`;
}
export function boundConversionDigest(base:string,section:string|null,bound:(message:string)=>{message:string;compact:boolean}){
 if(section===null)return bound(base);
 if(!section||section.length>2048)throw Error('CONVERSION_DIGEST_SECTION_INVALID');
 const result=bound(base+'\n\n'+section);
 const message=result.compact?result.message+'\n\n'+section:result.message;
 if(message.length>4096)throw Error('CONVERSION_DIGEST_MESSAGE_LIMIT');
 return {...result,message};
}
