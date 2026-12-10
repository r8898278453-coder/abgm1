import {withSqlTransactionConnection} from './core/transactions';
import {appendKnowledgeHistory,type KnowledgeEvent} from './knowledgeHistory';
import {websiteImportUrl} from './websiteImportPolicy';
import crypto from 'node:crypto';
import type {Pool,PoolConnection} from 'mysql2/promise';
import {SOURCE_MAX_BYTES,type KnowledgeSource} from '../shared/knowledge';
import type {ExtractedSource} from './knowledgeExtraction';
export class KnowledgeError extends Error{constructor(public status:number,public code:string){super(code);}}
export function originalKnowledgeBytes(row:any):Buffer{const bytes=Buffer.from(row.content_bytes);if(bytes.length!==Number(row.byte_size)||crypto.createHash('sha256').update(bytes).digest('hex')!==row.content_sha)throw new KnowledgeError(409,'SOURCE_CONTENT_CHANGED');return bytes;}
const metadata='extraction_job_id,(SELECT status FROM job_queue j WHERE j.id=knowledge_sources.extraction_job_id AND j.company_id=knowledge_sources.company_id) ingestion_job_status,source_url,fetched_at_ms,id,company_id,filename,media_type,byte_size,content_sha,extraction_state,extraction_code,CAST(revision AS CHAR) revision,approved_at,UNIX_TIMESTAMP(created_at)*1000 created_ms';
export const sourceDto=(row:any):KnowledgeSource=>({id:row.id,companyId:row.company_id,filename:row.filename,mediaType:row.media_type,byteSize:Number(row.byte_size),contentSha:row.content_sha,state:row.extraction_state,code:row.extraction_code,version:String(row.revision),approved:row.approved_at!=null,createdAtMs:Number(row.created_ms),extractionJobId:row.extraction_job_id||null,ingestionJobStatus:row.ingestion_job_status||null,sourceUrl:row.source_url||null,fetchedAtMs:row.fetched_at_ms==null?null:Number(row.fetched_at_ms)});
export async function listKnowledgeSources(pool:Pool,company:string){const [rows]:any=await pool.query(`SELECT ${metadata} FROM knowledge_sources WHERE company_id=? ORDER BY created_at DESC,id DESC LIMIT 50`,[company]);return rows.map(sourceDto);}
export async function storeKnowledgeSource(pool:Pool,company:string,name:string,bytes:Buffer,website?:{url:string;fetchedAtMs:number;mediaType?:string},actor='system'){
 return withSqlTransactionConnection(pool,async connection=>{const result=await storeKnowledgeSourceInTransaction(connection,company,name,bytes,website,actor);await connection.commit();return result;});
}
/** Caller owns the transaction; original, history and admission can commit atomically. */
export async function storeKnowledgeSourceInTransaction(connection:PoolConnection,company:string,name:string,bytes:Buffer,website?:{url:string;fetchedAtMs:number;mediaType?:string},actor='system'){
 if(!name.trim()||name.length>255||/[\x00-\x1f/\\]/.test(name)||!bytes.length||bytes.length>SOURCE_MAX_BYTES)throw new KnowledgeError(400,'SOURCE_INPUT_INVALID');
 if(website){websiteImportUrl(website.url);if(!Number.isSafeInteger(website.fetchedAtMs)||website.fetchedAtMs<0)throw new KnowledgeError(400,'WEBSITE_PROVENANCE_INVALID');}
 const extension=name.split('.').at(-1)?.toLowerCase(),mime=({pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain',md:'text/markdown',...(website?{html:website.mediaType||'text/html'}:{})} as any)[extension!];
 if(website&&(!/^text\/(?:html|plain)(?:;|$)/i.test(mime)||mime.length>128))throw new KnowledgeError(400,'WEBSITE_MEDIA_INVALID');
 if(!mime)throw new KnowledgeError(415,'SOURCE_TYPE_UNSUPPORTED');
 const id='ks_'+crypto.randomUUID().replaceAll('-',''),hash=crypto.createHash('sha256').update(bytes).digest('hex');
 const [owner]:any=await connection.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);if(owner.length!==1)throw new KnowledgeError(404,'WORKSPACE_NOT_FOUND');
  const [existing]:any=await connection.query('SELECT id,content_bytes FROM knowledge_sources WHERE company_id=? AND content_sha=?',[company,hash]);
  if(existing.length){if(!Buffer.from(existing[0].content_bytes).equals(bytes))throw new KnowledgeError(409,'SOURCE_HASH_CONFLICT');return {id:existing[0].id as string,reused:true};}
  const [budget]:any=await connection.query('SELECT COUNT(*) count,COALESCE(SUM(byte_size),0) bytes FROM knowledge_sources WHERE company_id=?',[company]);if(Number(budget[0].count)>=50||Number(budget[0].bytes)+bytes.length>32*1024*1024)throw new KnowledgeError(409,'SOURCE_STORAGE_LIMIT');
  await connection.query('INSERT INTO knowledge_sources(id,company_id,filename,media_type,byte_size,content_sha,content_bytes,source_url,fetched_at_ms) VALUES (?,?,?,?,?,?,?,?,?)',[id,company,name.trim(),mime,bytes.length,hash,bytes,website?.url||null,website?.fetchedAtMs??null]);await appendKnowledgeHistory(connection,company,id,'KNOWLEDGE_STORED','0','STORED',actor);return {id,reused:false};
}
/** Legacy unbound-source processing seam; queued sources must use the durable worker/lease owner. */
export async function claimKnowledgeExtraction(pool:Pool,company:string,id:string,expectedVersion?:string,actor='system'){
 return withSqlTransactionConnection(pool,async connection=>{const [rows]:any=await connection.query(`SELECT *,CAST(revision AS CHAR) version,claimed_at<DATE_SUB(NOW(),INTERVAL 10 MINUTE) stale FROM knowledge_sources WHERE company_id=? AND id=? FOR UPDATE`,[company,id]);
  if(rows.length!==1)throw new KnowledgeError(404,'SOURCE_NOT_FOUND');const row=rows[0];const original=originalKnowledgeBytes(row);if(row.extraction_job_id)throw new KnowledgeError(409,'USE_INGESTION_QUEUE');if(expectedVersion!==undefined&&row.version!==expectedVersion)throw new KnowledgeError(409,'SOURCE_RETRY_CHANGED');if(row.extraction_state==='PROCESSING'&&Number(row.stale)!==1)throw new KnowledgeError(409,'EXTRACTION_IN_PROGRESS');
  if(BigInt(row.version)>=18446744073709551614n)throw new KnowledgeError(409,'SOURCE_REVISION_EXHAUSTED');
  const version=String(BigInt(row.version)+1n);await connection.query("UPDATE knowledge_sources SET extraction_state='PROCESSING',extraction_code=NULL,extracted_text=NULL,chunks_json=NULL,approved_by=NULL,approved_at=NULL,revision=?,claimed_at=NOW() WHERE company_id=? AND id=?",[version,company,id]);await appendKnowledgeHistory(connection,company,id,'KNOWLEDGE_EXTRACTION_STARTED',version,'PROCESSING',actor);await connection.commit();return {filename:row.filename,bytes:original,version,website:row.source_url?{url:row.source_url,fetchedAtMs:Number(row.fetched_at_ms),contentType:row.media_type}:undefined};
 });
}
async function mutateSource(pool:Pool,company:string,id:string,version:string,event:KnowledgeEvent,state:string,actor:string,sql:string,args:any[],conflict:string){
 if(BigInt(version)>=18446744073709551615n)throw new KnowledgeError(409,'SOURCE_REVISION_EXHAUSTED');
 return withSqlTransactionConnection(pool,async connection=>{const [result]:any=await connection.query(sql,args);if(result.affectedRows!==1)throw new KnowledgeError(409,conflict);await appendKnowledgeHistory(connection,company,id,event,String(BigInt(version)+1n),state,actor);await connection.commit();});
}
export async function settleKnowledgeExtraction(pool:Pool,company:string,id:string,version:string,result:ExtractedSource,actor='system'){
 await mutateSource(pool,company,id,version,'KNOWLEDGE_EXTRACTION_SETTLED',result.state,actor,"UPDATE knowledge_sources SET extraction_state=?,extraction_code=?,extracted_text=?,chunks_json=?,revision=revision+1,claimed_at=NULL WHERE company_id=? AND id=? AND revision=CAST(? AS UNSIGNED) AND extraction_state='PROCESSING'",[result.state,result.code,result.text,result.chunks.length?JSON.stringify(result.chunks):null,company,id,version],'SOURCE_EXTRACTION_CHANGED');
}
export async function approveKnowledgeSource(pool:Pool,company:string,id:string,actor:string,version:string){
 await mutateSource(pool,company,id,version,'KNOWLEDGE_APPROVED','EXTRACTED',actor,"UPDATE knowledge_sources SET approved_by=?,approved_at=NOW(),revision=revision+1 WHERE company_id=? AND id=? AND revision=CAST(? AS UNSIGNED) AND extraction_state='EXTRACTED' AND extracted_text IS NOT NULL AND approved_at IS NULL AND CAST(content_sha AS BINARY)=CAST(SHA2(content_bytes,256) AS BINARY) AND byte_size=OCTET_LENGTH(content_bytes)",[actor,company,id,version],'SOURCE_APPROVAL_CHANGED');
}
export async function withdrawKnowledgeApproval(pool:Pool,company:string,id:string,version:string,actor='system'){await mutateSource(pool,company,id,version,'KNOWLEDGE_APPROVAL_WITHDRAWN','EXTRACTED',actor,"UPDATE knowledge_sources SET approved_by=NULL,approved_at=NULL,revision=revision+1 WHERE company_id=? AND id=? AND revision=CAST(? AS UNSIGNED) AND approved_at IS NOT NULL",[company,id,version],'SOURCE_APPROVAL_CHANGED');}
export async function deleteKnowledgeSource(pool:Pool,company:string,id:string,version:string,actor='system'){await mutateSource(pool,company,id,version,'KNOWLEDGE_DELETED','DELETED',actor,'DELETE FROM knowledge_sources WHERE company_id=? AND id=? AND revision=CAST(? AS UNSIGNED)',[company,id,version],'SOURCE_DELETE_CHANGED');}
export async function downloadKnowledgeSource(pool:Pool,company:string,id:string){const [rows]:any=await pool.query('SELECT filename,content_bytes,content_sha,byte_size FROM knowledge_sources WHERE company_id=? AND id=?',[company,id]);if(rows.length!==1)throw new KnowledgeError(404,'SOURCE_NOT_FOUND');originalKnowledgeBytes(rows[0]);return rows[0];}
export async function previewKnowledgeSource(pool:Pool,company:string,id:string){const [rows]:any=await pool.query(`SELECT ${metadata},chunks_json,content_bytes FROM knowledge_sources WHERE company_id=? AND id=?`,[company,id]);if(rows.length!==1)throw new KnowledgeError(404,'SOURCE_NOT_FOUND');originalKnowledgeBytes(rows[0]);return {source:sourceDto(rows[0]),chunks:JSON.parse(rows[0].chunks_json||'[]')};}
export async function readKnowledgeExcerpts(pool:Pool,company:string){const [rows]:any=await pool.query("SELECT id,filename,source_url,fetched_at_ms,content_sha,content_bytes,byte_size,CAST(revision AS CHAR) revision,chunks_json FROM knowledge_sources WHERE company_id=? AND extraction_state='EXTRACTED' AND approved_at IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 21",[company]);return {truncated:rows.length>20,rows:rows.slice(0,20).map((row:any)=>{originalKnowledgeBytes(row);const {content_bytes,byte_size,chunks_json,...metadata}=row;return{...metadata,chunks:JSON.parse(chunks_json||'[]')};})};}
