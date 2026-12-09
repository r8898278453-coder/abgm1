import type {Express,Request,Response} from 'express';
import type {DbUser,DbCompany} from './db';
import {AgencyError} from './agencyPolicy';
import type {AgencyOperation} from '../shared/agency';

/** Route owner only: existing repository, authorization and engine functions remain the execution owners. */
export interface AutonomousRouteDependencies {
  getDbPool:typeof import('./db').getDbPool;
  getCompanyById:typeof import('./db').getCompanyById;
  getAutonomousActionsByCompany:typeof import('./db').getAutonomousActionsByCompany;
  getAutonomousRecommendationsByCompany:typeof import('./db').getAutonomousRecommendationsByCompany;
  getAutonomousActionById:typeof import('./db').getAutonomousActionById;
  decideAutonomousAction:typeof import('./db').decideAutonomousAction;
  getAutonomousAuditLogsByCompany:typeof import('./db').getAutonomousAuditLogsByCompany;
  runAutonomousCycle:typeof import('./autonomousEngine').runAutonomousCycle;
  executeAutonomousAction:typeof import('./autonomousEngine').executeAutonomousAction;
  isGlobalEmergencyStopActive:typeof import('./autonomousEngine').isGlobalEmergencyStopActive;
  getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;
  resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;
  verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;company?:DbCompany;error?:string;status:number}>;
}
export function registerAutonomousRoutes(app:Express,deps:AutonomousRouteDependencies){
 const {getDbPool,getCompanyById,getAutonomousActionsByCompany,getAutonomousRecommendationsByCompany,getAutonomousActionById,decideAutonomousAction,getAutonomousAuditLogsByCompany,runAutonomousCycle,executeAutonomousAction,isGlobalEmergencyStopActive,getAuthUserFromRequest,resolveUserCompanyId,verifyCompanyWorkspaceAccess}=deps;

// GET /api/autonomous/status - Check autopilot engine health & kill-switch status
app.get('/api/autonomous/status', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const companyIdQuery = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, companyIdQuery);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const companyId = resolved.companyId;
    const company = await getCompanyById(companyId);

    if(!company){res.status(404).json({success:false,error:'Workspace not found'});return;}
    const rawAutopilot:unknown=company.autopilot_enabled;if(![true,false,0,1].some(value=>value===rawAutopilot)){res.status(503).json({success:false,error:'Autopilot state unavailable'});return;}
    const actions = await getAutonomousActionsByCompany(companyId);
    const recommendations = await getAutonomousRecommendationsByCompany(companyId);
    const pendingApprovals = actions.filter((a) => a.approval_status === 'pending_approval').length;

    res.json({
      success: true,
      companyId,
      autopilotEnabled: Boolean(company!.autopilot_enabled),
      globalEmergencyStop: isGlobalEmergencyStopActive(),
      activeKillSwitch: isGlobalEmergencyStopActive() || (company ? !company.autopilot_enabled : false),
      totalRecommendations: recommendations.length,
      totalActions: actions.length,
      pendingApprovals,
      lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND_APPROVE_EXECUTE_VERIFY_MEASURE',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});



// POST /api/autonomous/run-cycle - Trigger grounded observation & recommendation cycle
app.post('/api/autonomous/run-cycle', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const requestedCompanyId = req.body.companyId || req.body.company_id;
    const resolved = await resolveUserCompanyId(user, requestedCompanyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const companyId = resolved.companyId;

    const result = await runAutonomousCycle(companyId);

    res.json({
      success: true,
      result,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// GET /api/autonomous/recommendations - List grounded recommendations
app.get('/api/autonomous/recommendations', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const requestedCompanyId = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, requestedCompanyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const companyId = resolved.companyId;

    const recommendations = await getAutonomousRecommendationsByCompany(companyId);
    res.json({
      success: true,companyId,
      count: recommendations.length,
      recommendations,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// GET /api/autonomous/actions - List actions and execution state
app.get('/api/autonomous/actions', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const requestedCompanyId = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, requestedCompanyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const companyId = resolved.companyId;

    const actions = await getAutonomousActionsByCompany(companyId);
    res.json({
      success: true,companyId,
      count: actions.length,
      actions,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// POST /api/autonomous/actions/:id/approve - Approve an action
async function autonomousDecision(req:Request,res:Response,decision:'approved'|'rejected') {
    try {
      const user = await getAuthUserFromRequest(req);
      if (!user) {
        res.status(401).json({success:false,error:'Authentication required'});
        return;
      }
      const pool = await getDbPool();
      if (!pool) throw new AgencyError(503,'Action storage unavailable');
      const action = await decideAutonomousAction(pool,user,req.params.id,req.body?.companyId,decision);
      res.json({success:true,action,message:decision==='approved'?'Action approved.':'Action rejected.'});
    } catch (error) {
      res.status(error instanceof AgencyError?error.status:503).json({
        success:false,error:error instanceof AgencyError?error.code:'Action decision could not be confirmed',
      });
    }
}
app.post('/api/autonomous/actions/:id/approve', (req,res)=>autonomousDecision(req,res,'approved'));
app.post('/api/autonomous/actions/:id/reject', (req,res)=>autonomousDecision(req,res,'rejected'));

// POST /api/autonomous/actions/:id/execute - Execute action through 8-Stage Gate
app.post('/api/autonomous/actions/:id/execute', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const actionId = req.params.id;
    const action = await getAutonomousActionById(actionId);
    if (!action) {
      res.status(404).json({ success: false, error: 'Action not found' });
      return;
    }

    if(req.body?.companyId!==undefined&&req.body.companyId!==action.company_id){res.status(403).json({success:false,error:'Action workspace mismatch'});return;}
    const authCheck = await verifyCompanyWorkspaceAccess(user, action.company_id, 'execute');
    if (!authCheck.authorized) {
      res.status(authCheck.status).json({ success: false, error: authCheck.error });
      return;
    }

    const executionResult = await executeAutonomousAction(actionId, {
      userId: user.id,
      companyId: action.company_id,
      isPlatformAdmin: user.is_platform_admin,
      actor: user.email || user.full_name || user.id,
    });

    const httpStatus = executionResult.status === 'EXECUTED' ? 200 : 400;
    res.status(httpStatus).json({
      success: executionResult.status === 'EXECUTED',
      result: executionResult,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// GET /api/autonomous/audit-logs - Retrieve immutable audit logs
app.get('/api/autonomous/audit-logs', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const requestedCompanyId = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, requestedCompanyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const companyId = resolved.companyId;

    const logs = await getAutonomousAuditLogsByCompany(companyId);
    res.json({
      success: true,companyId,
      count: logs.length,
      logs,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});


}
