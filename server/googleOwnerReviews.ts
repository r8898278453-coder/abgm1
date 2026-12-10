import {googleBusinessBinding} from './googleBusinessAccess';
import {fixedProviderRequest} from './core/safeProviderRequest';
import {localProviderJson} from './localProviderJson';
import type {DbIntegration} from './db';
export type GoogleOwnerBinding=NonNullable<ReturnType<typeof googleBusinessBinding>>;
export function ownerReviewBinding(company:string,integration:Pick<DbIntegration,'company_id'|'provider'|'status'|'credentials'>|null){
 return integration?.company_id===company&&integration.provider==='google_gmb_oauth'&&['connected','verified'].includes(integration.status)?googleBusinessBinding(integration.credentials||{}):null;
}
/** Only the exact fully scoped provider resource can be used for public reply dispatch. */
export function ownerReviewName(binding:GoogleOwnerBinding,value:unknown):string|null{
 const prefix='accounts/'+binding.account+'/locations/'+binding.location+'/reviews/';
 return typeof value==='string'&&value.length<=255&&value.startsWith(prefix)&&/^[A-Za-z0-9_-]{1,255}$/.test(value.slice(prefix.length))?value:null;
}
export type OwnerReview={name:string;author:string;rating:number|null;content:string;date:string|null;replyText:string|null;replyDate:string|null};
const ratings:Record<string,number>={ONE:1,TWO:2,THREE:3,FOUR:4,FIVE:5};
function date(value:unknown){return typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString().slice(0,10):null;}
/** Read a bounded complete page set, never treat Places identifiers as owner resources. */
export async function readGoogleOwnerReviews(binding:GoogleOwnerBinding,transport:typeof fetch=fetch):Promise<OwnerReview[]>{
 const base='https://mybusiness.googleapis.com/v4/accounts/'+binding.account+'/locations/'+binding.location+'/reviews';
 const signal=AbortSignal.timeout(20000),seen=new Set<string>(),tokens=new Set<string>(),reviews:OwnerReview[]=[];let next='';
 for(let page=0;page<5;page++){
  const url=new URL(base);url.searchParams.set('pageSize','50');if(next)url.searchParams.set('pageToken',next);
  const response=await fixedProviderRequest('googleBusinessV4',url,{headers:{Authorization:'Bearer '+binding.token},signal},transport);
  const body=await localProviderJson(response,1024*1024);
  if(!body||typeof body!=='object'||Array.isArray(body)||body.reviews!==undefined&&!Array.isArray(body.reviews)||body.reviews?.length>50)throw Error('GBP_REVIEW_LIST_INVALID');
  for(const raw of body.reviews||[]){
   const name=ownerReviewName(binding,raw?.name);
   if(!name||seen.has(name))throw Error('GBP_REVIEW_RESOURCE_INVALID');
   seen.add(name);
   const rating=typeof raw.starRating==='string'&&Object.hasOwn(ratings,raw.starRating)?ratings[raw.starRating]:null;
   const content=typeof raw.comment==='string'?raw.comment.trim().slice(0,12000):'';
   const author=typeof raw.reviewer?.displayName==='string'?raw.reviewer.displayName.trim().slice(0,255)||'Google User':'Google User';
   const replyText=typeof raw.reviewReply?.comment==='string'&&raw.reviewReply.comment.trim()?raw.reviewReply.comment.slice(0,4096):null;
   reviews.push({name,author,rating,content,date:date(raw.createTime),replyText,replyDate:replyText?date(raw.reviewReply.updateTime):null});
  }
  if(body.nextPageToken===undefined||body.nextPageToken==='')return reviews;
  if(typeof body.nextPageToken!=='string'||body.nextPageToken.length>2048||tokens.has(body.nextPageToken))throw Error('GBP_REVIEW_CURSOR_INVALID');
  next=body.nextPageToken;tokens.add(next);
 }
 throw Error('GBP_REVIEW_PAGE_LIMIT');
}
