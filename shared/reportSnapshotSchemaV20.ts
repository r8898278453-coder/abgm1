import {canonicalSnapshotReportV19,SNAPSHOT_ACTIVITY_V19,SNAPSHOT_BACKLOG_V19} from './reportSnapshotSchemaV19';

const queueOutcomes = {
 queueCohortWaiting:'Admitted queue jobs waiting at capture',
 queueCohortRunning:'Admitted queue jobs running at capture',
 queueCohortSucceeded:'Admitted queue jobs succeeded at capture',
 queueCohortFailed:'Admitted queue jobs failed at capture',
 queueCohortCancelled:'Admitted queue jobs cancelled at capture',
 queueCohortUnclassified:'Admitted queue jobs with unavailable state at capture',
} as const;

export const SNAPSHOT_ACTIVITY_V20 = {...SNAPSHOT_ACTIVITY_V19,...queueOutcomes};
export const SNAPSHOT_BACKLOG_V20 = SNAPSHOT_BACKLOG_V19;
export const SNAPSHOT_METRICS_V20 = {activity:Object.keys(SNAPSHOT_ACTIVITY_V20),backlog:Object.keys(SNAPSHOT_BACKLOG_V20)};

export function canonicalSnapshotReportV20(input: Parameters<typeof canonicalSnapshotReportV19>[0]) {
 const base = canonicalSnapshotReportV19(input);
 const outcomes = Object.fromEntries(Object.keys(queueOutcomes).map(key=>{
  const value = input.activity?.[key];
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('SNAPSHOT_QUEUE_OUTCOME_INVALID');
  return [key,value];
 }));
 if (Object.values(outcomes).reduce((sum,value)=>sum+value,0) !== base.activity.queueAdmitted) {
  throw new Error('SNAPSHOT_QUEUE_OUTCOMES_UNRECONCILED');
 }
 return {...base,activity:{...base.activity,...outcomes}};
}
