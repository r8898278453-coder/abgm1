import {getDbPool} from './db';
import {withReadOnlySqlDeadline,type ReadOnlySql} from './readOnlySqlDeadline';
import {resolveNotificationDispatchContext} from './notificationPolicies';
import {readProspectConversionReport} from './prospectConversionReport';
import {reportCount} from './prospectConversionReportPolicy';
import {conversionDigestBinding,conversionDigestDate,formatConversionDigest,unavailableConversionDigest} from './prospectConversionDigestPolicy';

type Plan={company:string;dueAt:number;actorId:string;bindingHash:string;policyVersion:string;text:string};
const configured=(company:string)=>conversionDigestBinding(process.env.PROSPECT_CONVERSION_DIGEST_BINDINGS,company);
async function current(sql:ReadOnlySql,company:string,dueAt:number){
 const [[clock]]=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');
 const now=reportCount(clock?.nowMs);if(now<dueAt)throw Error('CONVERSION_DIGEST_CLOCK_INVALID');
 return resolveNotificationDispatchContext(sql,company,'daily_digest',dueAt,now);
}
/** Opt-in supplements the existing occurrence; no new notification or provider call. */
export async function getProspectConversionDigest(company:string,dueAt:number,canStart:()=>boolean):Promise<Plan|null>{
 const expected=configured(company);if(!expected||!canStart())return null;
 try{
  const date=conversionDigestDate(dueAt),pool=await getDbPool();if(!pool||!canStart())return null;
  const context=await withReadOnlySqlDeadline(pool,sql=>current(sql,company,dueAt));
  if(!context||context.binding.hash!==expected||!canStart())return null;
  const plan={company,dueAt,actorId:context.actor.id,bindingHash:context.binding.hash,policyVersion:context.policy.version};
  let text=unavailableConversionDigest(date);
  try{const report=await readProspectConversionReport(pool,company,plan.actorId,date);text=formatConversionDigest({...report,success:true,companyId:company},company,date);}catch{/* Do not replace unavailable counts with zeros. */}
  return canStart()&&configured(company)===expected?{...plan,text}:null;
 }catch{return null; /* No confirmed policy/binding: don't add private metrics. */}
}
/** Existing occurrence admission already owns the company lock. Recheck exact prepared policy and recipient binding. */
export async function admitProspectConversionDigest(sql:ReadOnlySql,plan:Plan,policyVersion:string){
 if(policyVersion!==plan.policyVersion||configured(plan.company)!==plan.bindingHash)return false;
 const context=await current(sql,plan.company,plan.dueAt);
 return Boolean(context&&context.actor.id===plan.actorId&&context.policy.version===plan.policyVersion&&context.binding.hash===plan.bindingHash);
}
