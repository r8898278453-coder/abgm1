import {featureSessionRevision,subscribeFeatureSession} from './featureSession';

/** One cancellable lifetime for a loaded workspace, scoped to the authenticated actor. */
export function createWorkspaceRequestScope(companyId:string){
 const revision=featureSessionRevision(),controller=new AbortController();
 let unsubscribe=()=>{};
 const cancel=()=>{controller.abort();unsubscribe();};
 const isCurrent=()=>!controller.signal.aborted&&featureSessionRevision()===revision;
 unsubscribe=subscribeFeatureSession(()=>{if(!isCurrent())cancel();});
 return {companyId,signal:controller.signal,isCurrent,cancel};
}
