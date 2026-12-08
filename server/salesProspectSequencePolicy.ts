import {evidenceHash,validId,validKey} from './salesProspectEvidencePolicy';

/** Review binding only. It is not a send permit and cannot be used as one. */
export type ProspectSequenceReviewBinding={sourceId:string;observationKey:string;reviewFingerprint:string};
export function validSequenceBinding(v:unknown):v is ProspectSequenceReviewBinding{
 if(!v||typeof v!=='object'||Array.isArray(v))return false;
 const b=v as Record<string,unknown>;
 return Object.keys(b).length===3&&validId(b.sourceId)&&validKey(b.observationKey)&&validKey(b.reviewFingerprint);
}
export type ProspectSequenceFacts={
 companyId:string;leadId:string;sourceId:string;observationKey:string;contactHash:string;permissionVersion:string;policyVersion:string;
 companyEvidenceId:string;consentEvidenceId:string;mailboxEvidenceId:string;leadStage:string;
 inboundCount:string;qualificationRevisionFingerprint:string;
};
export function sequenceReviewFingerprint(f:ProspectSequenceFacts){
 if(![f.companyId,f.leadId,f.sourceId].every(validId)||![f.observationKey,f.contactHash,f.companyEvidenceId,f.consentEvidenceId,f.mailboxEvidenceId,f.qualificationRevisionFingerprint].every(validKey)||!/^([1-9][0-9]{0,14})$/.test(f.permissionVersion)||! /^(0|[1-9][0-9]{0,14})$/.test(f.policyVersion)||! /^(0|[1-9][0-9]{0,19})$/.test(f.inboundCount)||typeof f.leadStage!=='string'||!f.leadStage||f.leadStage.length>32)throw Error('PROSPECT_SEQUENCE_FACTS_INVALID');
 return evidenceHash(['prospect-email-review-v1',f.companyId,f.leadId,f.sourceId,f.observationKey,f.contactHash,f.permissionVersion,f.policyVersion,f.companyEvidenceId,f.consentEvidenceId,f.mailboxEvidenceId,f.leadStage,f.inboundCount,f.qualificationRevisionFingerprint]);
}
export type SequenceChecks={enabled:boolean;globalStopped:boolean;paused:boolean;terminal:boolean;booked:boolean;handoff:boolean;allowed:boolean;suppressed:boolean;excluded:boolean;companyCurrent:boolean;consentCurrent:boolean;mailboxCurrent:boolean;uncertain:boolean};
export function sequenceReviewReason(c:SequenceChecks):string|null{
 if(!c.enabled)return 'PROSPECT_EVIDENCE_DISABLED';
 if(c.globalStopped)return 'GLOBAL_EMERGENCY_STOP';
 if(c.terminal)return 'OUTCOME_CHANGED';
 if(c.booked)return 'BOOKING_RECORDED';
 if(c.handoff)return 'HUMAN_HANDOFF_REQUIRED';
 if(c.suppressed)return 'SALES_EMAIL_SUPPRESSED';
 if(!c.allowed)return 'WORKFLOW_PERMISSION_REQUIRED';
 if(c.excluded)return 'PROSPECT_DOMAIN_EXCLUDED';
 if(!c.companyCurrent)return 'PROSPECT_COMPANY_MATCH_CHANGED';
 if(!c.consentCurrent)return 'PROSPECT_MARKETING_CONSENT_REQUIRED';
 if(!c.mailboxCurrent)return 'PROSPECT_MAILBOX_PROOF_REQUIRED';
 if(c.uncertain)return 'SALES_SEND_RECONCILIATION_REQUIRED';
 if(c.paused)return 'SALES_PAUSED';
 return null;
}
export function sequenceBindingReason(expected:ProspectSequenceReviewBinding,actual:ProspectSequenceFacts,baselineInbound?:string){
 if(!validSequenceBinding(expected)||expected.sourceId!==actual.sourceId||expected.observationKey!==actual.observationKey)return 'PROSPECT_SEQUENCE_BINDING_INVALID';
 if(baselineInbound!==undefined&&actual.inboundCount!==baselineInbound)return 'CONTACT_REPLIED';
 return expected.reviewFingerprint===sequenceReviewFingerprint(actual)?null:'PROSPECT_SEQUENCE_REVIEW_CHANGED';
}
