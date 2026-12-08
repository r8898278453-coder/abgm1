import {DiscoveryError} from './jsonFeedDiscoveryPolicy';
const nameKey=(name:string)=>name.trim().toLowerCase();
export const COMPANY_REVIEW_LIMIT=50;
type Candidate={id:string;company_id:string;company:string|null};
// Name equality is a review hint only. Do not strip legal suffixes, punctuation or accents.
export function companyNameCandidates(companyId:string,companyName:string,rows:readonly Candidate[]){
 if(rows.length>COMPANY_REVIEW_LIMIT+1)throw new DiscoveryError(503,'DISCOVERY_MATCH_LIMIT_INVALID');
 const ids=new Set<string>();
 for(const row of rows){if(row.company_id!==companyId||typeof row.id!=='string'||!row.id||row.id.length>64||ids.has(row.id)||row.company!==null&&typeof row.company!=='string')throw new DiscoveryError(503,'DISCOVERY_MATCH_SCOPE_INVALID');ids.add(row.id);}
 if(rows.length>COMPANY_REVIEW_LIMIT)return{limited:true,candidates:[] as Candidate[]};
 return{limited:false,candidates:rows.filter(row=>typeof row.company==='string'&&nameKey(row.company)===nameKey(companyName))};
}
export function companyMatchState(candidates:readonly Candidate[],groups:readonly {id:string;matchedLeadIds:string[]}[],limited=false){
 if(limited){if(candidates.length||groups.length)throw new DiscoveryError(503,'DISCOVERY_MATCH_SCOPE_INVALID');return{state:'CANDIDATE_LIMIT' as const,groups:[],companyVerified:false,marketingConsent:false,outreachEligible:false};}
 const remaining=new Set(candidates.map(row=>row.id)),groupIds=new Set<string>();
 const clean=groups.map(group=>{
  if(typeof group.id!=='string'||!group.id||group.id.length>64||groupIds.has(group.id)||!Array.isArray(group.matchedLeadIds)||!group.matchedLeadIds.length)throw new DiscoveryError(503,'DISCOVERY_MATCH_GROUP_INVALID');groupIds.add(group.id);
  for(const id of group.matchedLeadIds)if(!remaining.delete(id))throw new DiscoveryError(503,'DISCOVERY_MATCH_GROUP_INVALID');
  return{canonicalLeadId:group.id,matchedLeadIds:[...group.matchedLeadIds].sort()};
 });
 if(remaining.size)throw new DiscoveryError(503,'DISCOVERY_MATCH_GROUP_INVALID');
 return{state:clean.length===0?'NO_NAME_CANDIDATE' as const:clean.length===1?'SINGLE_NAME_CANDIDATE' as const:'AMBIGUOUS_NAME_CANDIDATES' as const,groups:clean,companyVerified:false,marketingConsent:false,outreachEligible:false};
}
