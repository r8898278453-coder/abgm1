import {defineSqlMigration} from './manifestV1';
const hash='CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL',id='VARCHAR(64) NOT NULL',ms='BIGINT UNSIGNED NOT NULL';
export const RESEND_QUOTA_TABLES={
 sales_resend_quota_reservations:{columns:{company_id:id,dispatch_key:hash,reserved_at_ms:ms},primary:['company_id','dispatch_key'],indexes:{idx_resend_quota_time:['reserved_at_ms','company_id']}},
} as const;
export const RESEND_QUOTA_CHECKS=Object.entries(RESEND_QUOTA_TABLES).flatMap(([table,d])=>[
 {code:'MIGRATION_RESEND_QUOTA_COLUMNS',sql:`SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' AND (ENGINE<>'InnoDB' OR ${Object.entries(d.columns).map(([name,def])=>{const width=def.match(/\((\d+)\)/)?.[1];return `NOT EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS c WHERE c.TABLE_SCHEMA=DATABASE() AND c.TABLE_NAME=t.TABLE_NAME AND c.COLUMN_NAME='${name}' AND c.DATA_TYPE='${def.split(/[ (]/)[0].toLowerCase()}' AND c.IS_NULLABLE='${def.endsWith('NOT NULL')?'NO':'YES'}' ${width?`AND c.CHARACTER_MAXIMUM_LENGTH=${width}`:''} ${def.includes('ascii_bin')?"AND c.COLLATION_NAME='ascii_bin'":''} ${def.includes('UNSIGNED')?"AND c.COLUMN_TYPE LIKE '%unsigned%'":''})`;}).join(' OR ')})`},
 {code:'MIGRATION_RESEND_QUOTA_INDEXES',sql:`SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' AND INDEX_NAME IN (${['PRIMARY',...Object.keys(d.indexes)].map(n=>"'"+n+"'").join(',')}) GROUP BY INDEX_NAME HAVING SUM(SUB_PART IS NOT NULL)<>0 OR ${Object.entries({PRIMARY:d.primary,...d.indexes}).map(([name,cols])=>`(INDEX_NAME='${name}' AND (MIN(NON_UNIQUE)<>${name==='PRIMARY'?0:1} OR GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)<>'${cols.join(',')}'))`).join(' OR ')}`},
 {code:'MIGRATION_RESEND_QUOTA_PRIMARY',sql:`SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' AND NOT EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS s WHERE s.TABLE_SCHEMA=DATABASE() AND s.TABLE_NAME=t.TABLE_NAME AND s.INDEX_NAME='PRIMARY')`},
]);
export const salesResendQuota=defineSqlMigration({name:'068_sales_resend_quota',preflight:RESEND_QUOTA_CHECKS,statements:Object.entries(RESEND_QUOTA_TABLES).flatMap(([table,d])=>[
 `CREATE TABLE IF NOT EXISTS ${table} (${Object.entries(d.columns).map(([name,type])=>name+' '+type).join(',')},PRIMARY KEY(${d.primary.join(',')})${Object.entries(d.indexes).map(([name,cols])=>`,KEY ${name}(${cols.join(',')})`).join('')}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
 ...Object.entries(d.indexes).map(([name,cols])=>`CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${cols.join(',')})`),
])});
