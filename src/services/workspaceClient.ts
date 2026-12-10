import {createWorkspaceSaver} from './workspaceSaver';
import {saveCompanyData} from './authService';
import type {createWorkspaceRequestScope} from './workspaceRequestScope';
/** Canonical versioned profile writer, including the explicit initial company setup. */
export function createScopedWorkspaceSaver(scope:ReturnType<typeof createWorkspaceRequestScope>,version:string,isCurrent=scope.isCurrent){
 return createWorkspaceSaver(version,()=>scope.isCurrent()&&isCurrent(),(data,expected)=>saveCompanyData(scope.companyId,data,expected,scope.signal));
}
