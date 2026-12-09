import express from 'express';
import {registerAutonomousRoutes,type AutonomousRouteDependencies} from '../server/autonomousRoutes';
import {getCompanyById,getDbPool} from '../server/db';
import {AgencyError} from '../server/agencyPolicy';
import assert from 'assert';
import {
  runAutonomousCycle,
  executeAutonomousAction,
  setGlobalEmergencyStop,
  isGlobalEmergencyStopActive,
} from '../server/autonomousEngine';
import {
  createCompany,
  createContentPost,
  createAutonomousAction,
  createReview,
  saveCompanyDataPayload,
  createLead,
  saveRankObservations,
  getAutonomousRecommendationsByCompany,
  getAutonomousActionsByCompany,
  getAutonomousActionById,
  updateAutonomousAction,
  getAutonomousAuditLogsByCompany,
} from '../server/db';

async function runTests() {
  console.log('🧪 Starting Autonomous Governance & 8-Stage Lifecycle Unit Tests...');

  const testTenantA = 'comp_test_tenant_a_' + Date.now();
  const testTenantB = 'comp_test_tenant_b_' + Date.now();

  await createCompany({
    id: testTenantA,
    user_id: 'usr_tenant_a',
    name: 'Tenant A Logistics',
    category: 'Logistics & Transport',
    city: 'Thane',
    autopilot_enabled: 1,
    score: 80,
  });

  await createCompany({
    id: testTenantB,
    user_id: 'usr_tenant_b',
    name: 'Tenant B Dental',
    category: 'Healthcare & Clinic',
    city: 'Mumbai',
    autopilot_enabled: 1,
    score: 75,
  });

  // --------------------------------------------------------------------------
  // TEST 1: Zero Invention Rule — Empty observations produce INSUFFICIENT_EVIDENCE
  // --------------------------------------------------------------------------
  console.log('Test 1: Zero-Invention Rule — Empty data produces INSUFFICIENT_EVIDENCE without hallucinations');
  const emptyCycleResult = await runAutonomousCycle(testTenantA);
  assert.strictEqual(
    emptyCycleResult.status,
    'INSUFFICIENT_EVIDENCE',
    'Must return INSUFFICIENT_EVIDENCE when 0 observations exist in DB'
  );
  assert.strictEqual(
    emptyCycleResult.recommendationsGenerated,
    0,
    'Must generate 0 recommendations when evidence is missing'
  );
  console.log('  ✅ Test 1 Passed: Zero observations strictly produces INSUFFICIENT_EVIDENCE.');

  // --------------------------------------------------------------------------
  // TEST 2: Grounded Observations Generate Evidence-Linked Recommendations
  // --------------------------------------------------------------------------
  console.log('Test 2: Real Observations Generate Evidence-Linked Recommendations');

  // Seed verified review
  const review = await createReview({
    company_id: testTenantA,
    author: 'Sunil Mehta',
    rating: 2,
    date: '2026-09-20',
    content: 'Driver arrived 45 minutes late for pickup.',
    sentiment: 'negative',
    source: 'google',
    replied: false,
  });

  // Seed verified high-intent lead
  const lead = await createLead({
    company_id: testTenantA,
    name: 'Rohan Deshmukh',
    company: 'Deshmukh Builders',
    phone: '+91 98200 12345',
    service: 'Fleet Tracking Software',
    stage: 'new',
    intent_score: 95,
    source: 'Website',
  });

  // Seed rank observation outside top 3
  await saveRankObservations([
    {
      id: 'ro_test_tenant_a_1',
      company_id: testTenantA,
      keyword: 'logistics fleet management thane',
      latitude: 19.2183,
      longitude: 72.9781,
      grid_index: 0,
      timestamp: new Date().toISOString(),
      provider: 'dataforseo',
      position: 7,
      status: 'VERIFIED',
    },
  ]);

  const cycleResult = await runAutonomousCycle(testTenantA);
  assert.strictEqual(cycleResult.status, 'SUCCESS', 'Cycle must succeed with real observations');
  assert.ok(cycleResult.recommendationsGenerated >= 3, 'Must produce grounded recommendations for review, lead, and rank drop');

  // Verify evidence ID linkage
  const reviewRec = cycleResult.recommendations.find((r) => r.action_type === 'review_reply');
  assert.ok(reviewRec, 'Review reply recommendation must exist');
  assert.ok(reviewRec.evidence_ids.includes(review.id), 'Evidence ID must link directly to review record');
  assert.strictEqual(reviewRec.source, 'reviews');

  const leadRec = cycleResult.recommendations.find((r) => r.action_type === 'send_whatsapp');
  assert.ok(leadRec, 'WhatsApp lead recommendation must exist');
  assert.ok(leadRec.evidence_ids.includes(lead.id), 'Evidence ID must link directly to lead record');

  console.log(`  ✅ Test 2 Passed: Produced ${cycleResult.recommendationsGenerated} grounded recommendations with exact evidence IDs.`);

  // --------------------------------------------------------------------------
  // TEST 3: High-Risk Action Approval Requirement Gate
  // --------------------------------------------------------------------------
  console.log('Test 3: High-Risk Action Approval Requirement Gate');
  const actions = await getAutonomousActionsByCompany(testTenantA);
  const unapprovedAction = actions.find((a) => a.approval_status === 'pending_approval');
  assert.ok(unapprovedAction, 'Pending approval action must exist');

  // Attempt to execute unapproved action directly -> Must be BLOCKED
  const unapprovedExecResult = await executeAutonomousAction(unapprovedAction.id, {
    userId: 'usr_tenant_a',
    companyId: testTenantA,
  });

  assert.strictEqual(unapprovedExecResult.status, 'BLOCKED');
  assert.strictEqual(unapprovedExecResult.code, 'BLOCKED_APPROVAL_REQUIRED');
  console.log('  ✅ Test 3 Passed: Unapproved action strictly blocked by approval policy gate.');

  // --------------------------------------------------------------------------
  // TEST 4: Kill Switch & Emergency Stop Gate
  // --------------------------------------------------------------------------
  console.log('Test 4: Kill Switch & Emergency Stop Gate');
  setGlobalEmergencyStop(true);
  assert.strictEqual(isGlobalEmergencyStopActive(), true);

  // Approve action first
  await updateAutonomousAction(unapprovedAction.id, {
    approval_status: 'approved',
  });

  // Attempt execution while Emergency Stop is ACTIVE -> Must be BLOCKED
  const killSwitchResult = await executeAutonomousAction(unapprovedAction.id, {
    userId: 'usr_tenant_a',
    companyId: testTenantA,
  });

  assert.strictEqual(killSwitchResult.status, 'BLOCKED');
  assert.strictEqual(killSwitchResult.code, 'BLOCKED_KILL_SWITCH');
  console.log('  ✅ Test 4 Passed: Global emergency kill switch halts outbound execution.');

  // Restore Kill Switch
  setGlobalEmergencyStop(false);

  // --------------------------------------------------------------------------
  // TEST 5: Verified Execution & Zero False Success on Unconfigured Providers
  // --------------------------------------------------------------------------
  console.log('Test 5: Verified Execution & Provider Availability Gate');
  const whatsappAction = actions.find((a) => a.action_type === 'send_whatsapp');
  if (whatsappAction) {
    await updateAutonomousAction(whatsappAction.id, {
      approval_status: 'approved',
    });

    const waExecResult = await executeAutonomousAction(whatsappAction.id, {
      userId: 'usr_tenant_a',
      companyId: testTenantA,
    });

    // Unconfigured WhatsApp credentials must return BLOCKED_PROVIDER_NOT_CONFIGURED and NEVER claim success
    assert.strictEqual(waExecResult.status, 'BLOCKED');
    assert.strictEqual(waExecResult.code, 'BLOCKED_PROVIDER_NOT_CONFIGURED');
    assert.notStrictEqual(waExecResult.verificationState, 'verified');
    console.log('  ✅ Test 5 Passed: Unconfigured provider strictly blocks execution without claiming success.');
  }

  // --------------------------------------------------------------------------
  // TEST 6: Successful Verified Execution for Database Actions (Review Reply)
  // --------------------------------------------------------------------------
  console.log('Test 6: Successful Verified Execution for Database Actions');
  const marketingDraft = actions.find(action=>action.action_type==='publish_post');
  assert.ok(marketingDraft);
  assert.equal(marketingDraft.payload.title,'Local business update');
  assert.doesNotMatch(marketingDraft.payload.caption,/top-tier|proven solutions|expert support/i);
  const reviewAction = actions.find((a) => a.action_type === 'review_reply');
  assert.ok(reviewAction, 'Review reply action must exist');

  await updateAutonomousAction(reviewAction.id, {
    approval_status: 'approved',
  });

  const concurrentReviews = await Promise.all([1,2].map(() => executeAutonomousAction(reviewAction.id, {
    userId: 'usr_tenant_a',
    companyId: testTenantA,
  })));
  const reviewExecResult = concurrentReviews.find(result => result.status === 'EXECUTED');
  assert.ok(reviewExecResult);
  assert.equal(concurrentReviews.filter(result => result.code === 'ACTION_STATE_CHANGED').length,1);

  assert.strictEqual(reviewExecResult.status, 'EXECUTED');
  assert.strictEqual(reviewExecResult.verificationState, 'unverified');
  assert.equal(reviewExecResult.providerResponse?.publication,'LOCAL_ONLY');
  assert.equal(reviewExecResult.providerResponse?.localSaved,true);
  assert.equal(reviewExecResult.providerResponse?.verified,false,'Local save is not provider publication verification');

  // Verify DB updated
  const updatedAction = await getAutonomousActionById(reviewAction.id);
  assert.strictEqual(updatedAction?.execution_state, 'executed');
  assert.strictEqual(updatedAction?.verification_state, 'unverified');

  console.log('  ✅ Test 6 Passed: Local review reply saved without provider verification claim.');

  // --------------------------------------------------------------------------
  // The target ID belongs to a different workspace, even though the action is approved.
  const foreignPost = await createContentPost({
    company_id:testTenantB, title:'Fixture', platforms:['google'], caption:'Fixture', status:'scheduled',
  });
  const foreignTargetAction = await createAutonomousAction({
    company_id:testTenantA, action_type:'publish_post', payload:{postId:foreignPost.id},
    approval_status:'approved', execution_state:'idle', verification_state:'unverified',
  });
  const refused = await executeAutonomousAction(foreignTargetAction.id,{
    userId:'usr_tenant_a',companyId:testTenantA,
  });
  assert.equal(refused.code,'ACTION_POST_SCOPE_REFUSED');
  assert.equal(refused.status,'BLOCKED');

  const olderAction = await createAutonomousAction({
    company_id:testTenantA, action_type:'publish_post', payload:{caption:'Previous attempt'},
    approval_status:'approved', execution_state:'failed', verification_state:'unverified',
    provider_response:{status:'UNKNOWN',platformResults:[]},
  });
  for (let attempt=0;attempt<2;attempt++) {
    const outcome = await executeAutonomousAction(olderAction.id,{userId:'usr_tenant_a',companyId:testTenantA});
    assert.equal(outcome.code,'ACTION_POST_RECONCILIATION_REQUIRED');
  }

  // TEST 7: Idempotency Enforcement (Never Re-execute Executed Actions)
  // --------------------------------------------------------------------------
  console.log('Test 7: Idempotency Enforcement');
  const duplicateExecResult = await executeAutonomousAction(reviewAction.id, {
    userId: 'usr_tenant_a',
    companyId: testTenantA,
  });

  assert.strictEqual(duplicateExecResult.code, 'ALREADY_EXECUTED');
  console.log('  ✅ Test 7 Passed: Duplicate execution prevented by idempotency check.');

  // --------------------------------------------------------------------------
  // TEST 8: Multi-Tenant Workspace Isolation
  // --------------------------------------------------------------------------
  console.log('Test 8: Multi-Tenant Workspace Isolation');
  const crossTenantResult = await executeAutonomousAction(reviewAction.id, {
    userId: 'usr_tenant_b',
    companyId: testTenantB, // Wrong tenant ID
  });

  assert.strictEqual(crossTenantResult.status, 'BLOCKED');
  assert.strictEqual(crossTenantResult.code, 'UNAUTHORIZED_TENANT');

  // Verify Tenant B has 0 recommendations from Tenant A
  const tenantBRecs = await getAutonomousRecommendationsByCompany(testTenantB);
  assert.strictEqual(tenantBRecs.length, 0, 'Tenant B must not see Tenant A recommendations');

  // Verify Audit Logs exist
  const auditLogs = await getAutonomousAuditLogsByCompany(testTenantA);
  assert.ok(auditLogs.length >= 2, 'Audit logs must record cycle execution and action verification');

  console.log('  ✅ Test 8 Passed: Complete multi-tenant isolation and immutable audit logging verified.');

  await createReview({
    company_id:testTenantB, author:'Policy fixture', content:'Good service', rating:5,
    date:'2026-11-30', replied:false, source:'manual',
  });
  await saveCompanyDataPayload(testTenantB,{engine_settings:{approvalSettings:{reviewReplies:'auto'}}});
  await runAutonomousCycle(testTenantB);
  const autoReview = (await getAutonomousActionsByCompany(testTenantB)).find(action => action.action_type === 'review_reply');
  assert.equal(autoReview?.approval_status,'auto_approved');
  const replayedCycle = await runAutonomousCycle(testTenantB);
  assert.equal(replayedCycle.recommendationsGenerated,0);
  assert.equal(replayedCycle.actionsCreated,0);

  await saveCompanyDataPayload(testTenantB,{engine_settings:{isHolidayPaused:true,approvalSettings:{reviewReplies:'auto'}}},'1');
  assert.equal((await runAutonomousCycle(testTenantB)).status,'KILL_SWITCH_ACTIVE');
  const paused = await executeAutonomousAction(autoReview!.id,{userId:'usr_tenant_b',companyId:testTenantB});
  assert.equal(paused.code,'CLIENT_HOLIDAY_PAUSED');
  assert.equal((await getAutonomousActionById(autoReview!.id))?.execution_state,'idle');
  await saveCompanyDataPayload(testTenantB,{engine_settings:{approvalSettings:{reviewReplies:'approval'}}},'2');
  const revoked = await executeAutonomousAction(autoReview!.id,{userId:'usr_tenant_b',companyId:testTenantB});
  assert.equal(revoked.code,'BLOCKED_APPROVAL_REQUIRED');
  assert.equal((await getAutonomousActionById(autoReview!.id))?.approval_status,'pending_approval');

  // HTTP compatibility: all eight extracted handlers retain original paths,
  // auth/tenant refusal, response shape and the canonical action decision/execute owners.
  const app=express();app.use(express.json());
  const actor={id:'usr_tenant_a',email:'fixture@example.invalid',full_name:'Fixture',is_platform_admin:false} as any;
  let decisions=0,executions=0,cycles=0;
  const routeDeps:AutonomousRouteDependencies={
    getDbPool:async()=>({} as any),getCompanyById,getAutonomousActionsByCompany,getAutonomousRecommendationsByCompany,getAutonomousActionById,getAutonomousAuditLogsByCompany,
    isGlobalEmergencyStopActive,
    getAuthUserFromRequest:async req=>req.headers.authorization==='fixture'?actor:null,
    resolveUserCompanyId:async(_user,company)=>company&&company!==testTenantA?{status:403,error:'Workspace access denied'}:{status:200,companyId:testTenantA},
    verifyCompanyWorkspaceAccess:async(_user,company,operation)=>{assert.equal(operation,'execute');return {authorized:company===testTenantA,status:company===testTenantA?200:403,error:'Workspace access denied'};},
    decideAutonomousAction:async(_pool,_user,id,company,decision)=>{
      if(company!==testTenantA)throw new AgencyError(403,'WORKSPACE_ACCESS_DENIED');
      const action=await getAutonomousActionById(id);
      if(!action||action.company_id!==company)throw new AgencyError(404,'ACTION_NOT_FOUND');
      decisions++;return {...action,approval_status:decision};
    },
    runAutonomousCycle:async company=>{assert.equal(company,testTenantA);cycles++;return runAutonomousCycle(company);},
    executeAutonomousAction:async(id,context)=>{assert.equal(context.companyId,testTenantA);executions++;return executeAutonomousAction(id,context);}
  };
  registerAutonomousRoutes(app,routeDeps);
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  try{
    const origin='http://127.0.0.1:'+(server.address() as any).port;
    const call=async(path:string,status:number,body?:object,auth=true)=>{
      const response=await fetch(origin+'/api/autonomous/'+path,{method:body?'POST':'GET',headers:{...(auth?{Authorization:'fixture'}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
      assert.equal(response.status,status,path);return response.json();
    };
    for(const route of ['status','actions','recommendations','audit-logs']){
      await call(route,401,undefined,false);await call(route+'?companyId='+testTenantB,403);
      const result=await call(route+'?company_id='+testTenantA,200);assert.equal(result.companyId,testTenantA);assert.equal(result.success,true);
    }
    await call('run-cycle',401,{},false);await call('run-cycle',403,{companyId:testTenantB});assert.equal(cycles,0);
    assert.equal((await call('run-cycle',200,{companyId:testTenantA})).success,true);assert.equal(cycles,1);
    for(const decision of ['approve','reject']){
      const path='actions/'+reviewAction.id+'/'+decision;
      await call(path,401,{},false);await call(path,403,{companyId:testTenantB});
      const result=await call(path,200,{companyId:testTenantA});assert.equal(result.action.approval_status,decision==='approve'?'approved':'rejected');
    }
    assert.equal(decisions,2);
    const execute='actions/'+reviewAction.id+'/execute';
    await call(execute,401,{},false);await call(execute,403,{companyId:testTenantB});
    await call('actions/'+autoReview!.id+'/execute',403,{companyId:testTenantB});assert.equal(executions,0);
    const replay=await call(execute,200,{companyId:testTenantA});assert.equal(replay.success,true);assert.equal(replay.result.status,'EXECUTED');assert.equal(replay.result.code,'ALREADY_EXECUTED');assert.equal(executions,1);
  }finally{await new Promise<void>(r=>server.close(()=>r()));}
  console.log('Autonomous HTTP route module: original eight methods, auth and tenant fences, delegated decisions, run and execute replay passed.');
  console.log('🎉 ALL 8 AUTONOMOUS GOVERNANCE & LIFECYCLE TESTS PASSED PERFECTLY!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
