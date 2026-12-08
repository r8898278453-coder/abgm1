/** Resend usage limits verified 2026-12-06. Local caps intentionally leave inbound headroom. */
export const RESEND_FREE_QUOTA={providerDay:100,providerMonth:3000,globalDay:80,globalMonth:2400,tenantDay:20,tenantMonth:600,dayMs:86400000,monthMs:31*86400000} as const;
export type QuotaUsage={daily:number;monthly:number};
export type QuotaCounts={globalDay:number;globalMonth:number;tenantDay:number;tenantMonth:number};
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
function windowUsage(v:any,limit:number){
 if(!v||v.limit!==limit||![v.used,v.sent,v.received].every(count)||v.used!==v.sent+v.received)throw Error('RESEND_FREE_PLAN_UNCONFIRMED');
 return v.used as number;
}
/** A paid plan (daily limit=null), changed limits or malformed usage is not an acceptable fallback. */
export function parseResendFreeUsage(value:unknown):QuotaUsage{
 const v=value as any;if(v?.object!=='usage')throw Error('RESEND_USAGE_UNCONFIRMED');
 return{daily:windowUsage(v.emails?.daily,RESEND_FREE_QUOTA.providerDay),monthly:windowUsage(v.emails?.monthly,RESEND_FREE_QUOTA.providerMonth)};
}
export function quotaBlock(usage:QuotaUsage,c:QuotaCounts):string|null{
 if(![usage.daily,usage.monthly,c.globalDay,c.globalMonth,c.tenantDay,c.tenantMonth].every(count)||c.tenantDay>c.tenantMonth||c.globalDay>c.globalMonth||c.tenantDay>c.globalDay||c.tenantMonth>c.globalMonth)throw Error('RESEND_QUOTA_COUNTS_INVALID');
 const l=RESEND_FREE_QUOTA;
 if(c.tenantDay>=l.tenantDay||c.tenantMonth>=l.tenantMonth)return 'RESEND_TENANT_QUOTA_EXHAUSTED';
 // Deliberate double-counting: provider observations may lag local reservations, and API keys do not identify accounts.
 // A single deployment-wide pool protects shared accounts even when different keys are configured.
 if(usage.daily>=l.globalDay||usage.monthly>=l.globalMonth||c.globalDay>=l.globalDay-usage.daily||c.globalMonth>=l.globalMonth-usage.monthly)return 'RESEND_SHARED_QUOTA_EXHAUSTED';
 return null;
}
