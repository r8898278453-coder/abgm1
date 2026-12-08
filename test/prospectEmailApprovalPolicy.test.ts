import assert from 'node:assert/strict';
import {parseProspectEmailApprovalReview,prospectEmailDraftReviewHash,prospectEmailApprovalReviewEnabled,type ApprovalReviewScope} from '../server/prospectEmailApprovalPolicy';
const h=(x:string)=>x.repeat(64);
const scope:ApprovalReviewScope={companyId:'company1',actorId:'actor1',leadId:'lead1',taskId:'swt_'+'a'.repeat(32),enrollmentId:'swe_'+'b'.repeat(32),snapshotHash:h('c'),senderFingerprint:h('d'),taskVersion:'1',enrollmentVersion:'2',stepIndex:0};
const draft={requestKey:h('e'),recipient:'name@example.org',senderCheckedAtMs:1800000000000,subject:'Service follow-up',text:'Reviewed message.'};
const body={taskVersion:'1',enrollmentVersion:'2',draft};
assert.deepEqual(parseProspectEmailApprovalReview(body),body);
const fingerprint=prospectEmailDraftReviewHash(scope,draft);assert.match(fingerprint,/^[a-f0-9]{64}$/);assert.equal(prospectEmailDraftReviewHash({...scope},{...draft}),fingerprint);
for(const change of [{companyId:'company2'},{actorId:'actor2'},{leadId:'lead2'},{taskId:'swt_'+'f'.repeat(32)},{enrollmentId:'swe_'+'f'.repeat(32)},{snapshotHash:h('f')},{senderFingerprint:h('f')},{taskVersion:'2'},{enrollmentVersion:'3'},{stepIndex:1}])assert.notEqual(prospectEmailDraftReviewHash({...scope,...change},draft),fingerprint);
for(const change of [{requestKey:h('f')},{recipient:'other@example.org'},{senderCheckedAtMs:draft.senderCheckedAtMs+1},{subject:'Different subject'},{text:'Different text.'}])assert.notEqual(prospectEmailDraftReviewHash(scope,{...draft,...change}),fingerprint);
for(const d of [{...draft,text:' '},{...draft,subject:'bad\nheader'},{...draft,recipient:'Name@example.org'},{...draft,senderCheckedAtMs:NaN},{...draft,subject:' padded'},{...draft,text:'x'.repeat(4001)},{...draft,permit:true}])assert.throws(()=>parseProspectEmailApprovalReview({...body,draft:d}));
assert.throws(()=>parseProspectEmailApprovalReview({...body,send:true}));assert.throws(()=>prospectEmailDraftReviewHash({...scope,stepIndex:5},draft));
const old=process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW;try{delete process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW;assert.equal(prospectEmailApprovalReviewEnabled(),false);process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW='1';assert.equal(prospectEmailApprovalReviewEnabled(),false);process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW='true';assert.equal(prospectEmailApprovalReviewEnabled(),true);}finally{if(old===undefined)delete process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW;else process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW=old;}
console.log('Prospect email draft review: exact scope, content, versions, strict input and default-off fixtures passed.');
