import mysql from 'mysql2/promise';
import assert from 'node:assert/strict';
import {readOnlyDatabaseReport} from '../server/scripts/readOnlyDatabaseReport';
let closed=0,reads=0;const pool={end:async()=>{closed++;}} as any;
const ready={connection:'PASS',engine:'10.11.19-MariaDB',migrationTable:'PASS',appliedMigrations:29,pendingMigrations:0,requiredTables:'PASS',requiredIndexes:'PASS',schemaVersion:29,status:'READY'} as any;
const read=async(report:any)=>readOnlyDatabaseReport(async()=>pool,async()=>{reads++;return report;});
const result=await read(ready);assert.equal(result.exitCode,0);assert.equal(result.report.status,'READY');assert.ok(String(result.report.note).includes('not established'));assert.equal(closed,1);
for(const status of ['MIGRATION_REQUIRED','DATABASE_SCHEMA_OUTDATED','UNAVAILABLE']){const result=await read({...ready,status,error:'MIGRATION_LEDGER_AHEAD',private:'private-provider-body'});assert.equal(result.exitCode,1);assert.equal(result.report.code,'MIGRATION_LEDGER_AHEAD');assert.ok(!JSON.stringify(result).includes('private-'));}
for(const report of [{...ready,connection:'FAIL'},{...ready,pendingMigrations:1},{...ready,missingIndexes:['leads.required']},{...ready,status:'UNKNOWN'},{...ready,appliedMigrations:-1}])assert.equal((await read(report)).report.status,'UNAVAILABLE');
const unavailable=await readOnlyDatabaseReport(async()=>{throw new Error('private-password-and-host');},async()=>{throw new Error('must not read');});assert.equal(unavailable.exitCode,1);assert.ok(!JSON.stringify(unavailable).includes('private-'));
assert.equal((await readOnlyDatabaseReport(async()=>null,async()=>{throw new Error('must not read');})).report.status,'UNAVAILABLE');
assert.equal(closed,reads);
process.env.NODE_ENV='production';process.env.AUTH_SECRET='synthetic-runtime-authority-secret-not-for-production';Object.assign(process.env,{DB_HOST:'private-host.invalid',DB_NAME:'private-db',DB_USER:'private-user',DB_PASSWORD:'private-password'});
const originalFactory=mysql.createPool,originalWarn=console.warn;const warnings:string[]=[];
try{
 (mysql as any).createPool=()=>{throw Object.assign(new Error('private-password and private-host.invalid'),{code:'ER_ACCESS_DENIED_ERROR'});};console.warn=(...values)=>{warnings.push(values.join(' '));};
 const {getDbPool}=await import('../server/db');const failed=await readOnlyDatabaseReport(getDbPool,async()=>{throw new Error('must not verify');});assert.equal(failed.exitCode,1);assert.ok(!JSON.stringify(failed).includes('private-'));assert.equal(warnings.length,1);assert.ok(!warnings[0].includes('private-')&&!warnings[0].includes('in-memory'));assert.ok(warnings[0].includes('Production requests remain blocked'));
}finally{(mysql as any).createPool=originalFactory;console.warn=originalWarn;}
console.log('Database CLI reports: both readers use canonical schema evidence, only consistent READY exits0, invalid/future/unavailable states fail, raw detail excluded and command-owned pools close.');

for(const candidate of ['ECONNREFUSED','private-host-password',undefined]){const reported=await readOnlyDatabaseReport(async()=>null,async()=>{throw new Error('must not read');},()=>candidate);assert.equal((reported.report as any).transportCode,candidate==='ECONNREFUSED'?candidate:undefined);assert.ok(!JSON.stringify(reported).includes('private-host-password'));}

import {withSqlConnection,withSqlTransaction,withSqlTransactionConnection} from '../server/core/transactions';
const core=await import('../server/core/databasePool'),compatibility=await import('../server/db');
for(const name of ['getDbPool','getDbStatus','databaseConnectionDiagnostic','isProductionDatabaseMode','assertNotProductionFallback','handleDbError'] as const)assert.equal(compatibility[name],core[name]);
assert.equal(core.databaseConnectionDiagnostic(),'ER_ACCESS_DENIED_ERROR');
let failAt='',events:string[]=[];
const originalError=new Error('fixture failure');
const connection={
 beginTransaction:async()=>{events.push('begin');if(failAt==='begin')throw originalError;},
 commit:async()=>{events.push('commit');if(failAt==='commit')throw originalError;},
 rollback:async()=>{events.push('rollback');},
 release:()=>{events.push('release');}
} as any;
const fixturePool={getConnection:async()=>{events.push('acquire');if(failAt==='acquire')throw originalError;return connection;}};
const work=async(c:any)=>{assert.equal(c,connection);events.push('work');if(failAt==='work')throw originalError;return 42;};
assert.equal(await withSqlTransaction(fixturePool,work),42);assert.deepEqual(events,['acquire','begin','work','commit','release']);
for(const [failure,expected] of [['acquire',['acquire']],['begin',['acquire','begin','rollback','release']],['work',['acquire','begin','work','rollback','release']],['commit',['acquire','begin','work','commit','rollback','release']]] as const){
 failAt=failure;events=[];await assert.rejects(withSqlTransaction(fixturePool,work),error=>error===originalError);assert.deepEqual(events,expected);
}
failAt='';events=[];assert.equal(await withSqlTransactionConnection(fixturePool,async c=>{await c.commit();events.push('decode-after-commit');return 'cached';}),'cached');assert.deepEqual(events,['acquire','begin','commit','decode-after-commit','release']);
console.log('Canonical database core: compatibility exports share one pool, connection release, rollback and no retry on ambiguous commit, explicit commit ordering verified.');

// Duplicate-key recovery uses the retained connection after a confirmed rollback; it must not re-run the write.
failAt='work';events=[];
assert.equal(await withSqlTransactionConnection(fixturePool,work,async(c,error)=>{assert.equal(c,connection);assert.equal(error,originalError);events.push('recover');return 7;}),7);
assert.deepEqual(events,['acquire','begin','work','rollback','recover','release']);
events=[];await assert.rejects(withSqlTransactionConnection(fixturePool,work,async()=>{events.push('recover');throw originalError;}),error=>error===originalError);
assert.deepEqual(events,['acquire','begin','work','rollback','recover','release']);

// Multi-stage provider owners return a continuation, not a nested pool operation while retaining a connection.
failAt='';events=[];
const afterCommit=await withSqlTransactionConnection(fixturePool,async c=>{await c.commit();return async()=>{assert.deepEqual(events,['acquire','begin','commit','release']);events.push('reconcile');return 'done';};});
assert.equal(await afterCommit(),'done');assert.deepEqual(events,['acquire','begin','commit','release','reconcile']);
events=[];
const afterRollback=await withSqlTransactionConnection<()=>Promise<string>>(fixturePool,async()=>{throw originalError;},async(c,error)=>{assert.equal(c,connection);assert.equal(error,originalError);return async()=>{assert.deepEqual(events,['acquire','begin','rollback','release']);events.push('reconcile');return 'observed';};});
assert.equal(await afterRollback(),'observed');assert.deepEqual(events,['acquire','begin','rollback','release','reconcile']);

// Retained advisory-lock connection: acquisition precedes begin, unlock precedes release.
for(const failure of ['', 'work']){failAt=failure;events=[];const run=()=>withSqlConnection(fixturePool,async c=>{events.push('lock');try{await c.beginTransaction();const result=await work(c);await c.commit();return result;}catch(error){await c.rollback();throw error;}finally{events.push('unlock');}});if(failure){await assert.rejects(run(),error=>error===originalError);assert.deepEqual(events,['acquire','lock','begin','work','rollback','unlock','release']);}else{assert.equal(await run(),42);assert.deepEqual(events,['acquire','lock','begin','work','commit','unlock','release']);}}

// Repository-wide application ownership evidence (scripts/migrations deliberately excluded).
// Exact exceptions are intentional specialized connection lifecycles, not ordinary application transaction owners.
import {readdirSync,readFileSync} from 'node:fs';
import ts from 'typescript';
const architecturePaths=['server.ts',...readdirSync('server',{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.ts')).map(e=>'server/'+e.name),...readdirSync('server/core',{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.ts')).map(e=>'server/core/'+e.name)].sort();
const ownership:{path:string;acquire:number;begin:number;pool:number}[]=[];
for(const path of architecturePaths){const ast=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true);const row={path,acquire:0,begin:0,pool:0};const visit=(node:ts.Node)=>{if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)){switch(node.expression.name.text){case 'getConnection':row.acquire++;break;case 'beginTransaction':row.begin++;break;case 'createPool':row.pool++;break;}}ts.forEachChild(node,visit);};visit(ast);if(row.acquire||row.begin||row.pool)ownership.push(row);}
console.log('APPLICATION_SQL_OWNERS '+JSON.stringify(ownership));
assert.deepEqual(ownership.filter(row=>row.pool).map(row=>row.path),['server/core/databasePool.ts']);
assert.ok(ownership.some(row=>row.path==='server/core/transactions.ts'&&row.acquire===1&&row.begin===1));

// No new direct acquisition or transaction entry points outside these reviewed owners.
// Outbox retains a second transaction on the same core-owned connection; Meta and Reel
// admission retain explicit begin points inside withSqlConnection. Reel capacity spans a render.
// Migrator uses schema-authority connections; deadline and quota must destroy uncertain sockets.
assert.deepEqual(ownership,[
 {path:'server/actionOutbox.ts',acquire:0,begin:1,pool:0},
 {path:'server/core/databasePool.ts',acquire:1,begin:0,pool:1},
 {path:'server/core/transactions.ts',acquire:1,begin:1,pool:0},
 {path:'server/metaAdsControl.ts',acquire:0,begin:1,pool:0},
 {path:'server/migrator.ts',acquire:4,begin:0,pool:0},
 {path:'server/readOnlySqlDeadline.ts',acquire:1,begin:0,pool:0},
 {path:'server/reelJobs.ts',acquire:1,begin:1,pool:0},
 {path:'server/resendFreeQuota.ts',acquire:1,begin:1,pool:0},
]);
