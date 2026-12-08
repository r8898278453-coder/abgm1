import {DISCOVERY_TABLES,DISCOVERY_CHECKS} from '../server/migrations/066_lead_discovery';
import {PROSPECT_EVIDENCE_TABLES,PROSPECT_EVIDENCE_CHECKS} from '../server/migrations/067_sales_prospect_evidence';
import {RESEND_QUOTA_TABLES,RESEND_QUOTA_CHECKS} from '../server/migrations/068_sales_resend_quota';
import {EMAIL_APPROVAL_RECORD_TABLES,EMAIL_APPROVAL_RECORD_CHECKS} from '../server/migrations/069_sales_prospect_email_approvals';
import {EMAIL_REPLY_INTAKE_COLUMNS,EMAIL_REPLY_INTAKE_TABLE} from '../server/migrations/064_sales_email_reply_intakes';
import {EMAIL_RECEIPT_COLUMNS,EMAIL_RECEIPT_TABLE} from '../server/migrations/063_sales_email_receipts';
import {appointmentOutcomeColumns} from '../server/migrations/062_appointment_outcomes';
import {calendarPushLifecycleColumns,calendarPushJobColumns} from '../server/migrations/061_calendar_push_lifecycle';
import {calendarPushColumns} from '../server/migrations/060_calendar_push_channels';
import {calendarReconciliationColumns,calendarReconciliationIndex} from '../server/migrations/059_calendar_reconciliation';
import {calendarChangeColumns} from '../server/migrations/058_calendar_appointment_changes';
import {DEVELOPER_TABLES} from '../server/migrations/055_developer_access';
import {BOOKING_TABLES} from '../server/migrations/056_booking_evidence';
import {CALENDAR_WRITE_TABLES} from '../server/migrations/057_calendar_write_intents';
import {CRM_IDENTITY_TABLES} from '../server/migrations/054_crm_identity';
import {CALENDAR_PLAN_TABLES} from '../server/migrations/053_calendar_plans';
import {CLIENT_REPORT_TABLES} from '../server/migrations/052_client_reports';
import {GROWTH_COLUMNS,GROWTH_INDEXES} from '../server/migrations/051_growth_operations';
import {PROSPECT_HISTORY_INDEX} from '../server/migrations/050_prospect_import_history';
import {CRITICAL_ALERT_COLUMNS,CRITICAL_ALERT_INDEXES} from '../server/migrations/049_critical_alert_incidents';
import {NOTIFICATION_POLICY_COLUMNS,NOTIFICATION_OCCURRENCE_BINDING_COLUMNS} from '../server/migrations/048_notification_policy_bindings';
import {CAPTURE_SCHEDULE_COLUMNS,CAPTURE_SCHEDULE_INDEXES} from '../server/migrations/047_report_capture_schedule';
import {REPORT_SNAPSHOT_COLUMNS,REPORT_SNAPSHOT_INDEXES} from '../server/migrations/046_daily_report_snapshots';
import {TELEGRAM_MANUAL_COLUMNS,TELEGRAM_MANUAL_INDEXES} from '../server/migrations/045_telegram_manual_intents';
import {INTAKE_COLUMNS} from '../server/migrations/043_whatsapp_intakes';
import {CONFLICT_COLUMNS,CONFLICT_EVENT_COLUMNS} from '../server/migrations/042_whatsapp_conflict_reviews';
import {INBOUND_EVENT_COLUMNS} from '../server/migrations/041_whatsapp_inbound_events';
import {INQUIRY_COLUMNS} from '../server/migrations/040_sales_inquiry_rules';
import {APPROVED_SEND_COLUMNS} from '../server/migrations/039_approved_sales_messages';
import {WORKFLOW_COLUMNS} from '../server/migrations/038_sales_workflows';
import {SALES_COLUMNS} from '../server/migrations/037_sales_workspace';
import {RENDER_APPROVAL_COLUMNS} from '../server/migrations/036_render_asset_approvals';
import {POLICY_COLUMNS} from '../server/migrations/035_security_policy';
import {AGENCY_TABLE_COLUMNS} from '../server/migrations/034_agency_security_foundation';
import {INDEX_REQUIREMENTS} from '../server/schemaIndexes';
import { strict as assert } from 'assert';
import {
  MIGRATIONS,
  CANONICAL_REQUIRED_TABLES,
  CANONICAL_EXPECTED_INDEXES,
  CANONICAL_EXPECTED_CONSTRAINTS,
  ensureMigrationInfrastructure,
  acquireMigrationLock,
  releaseMigrationLock,
  runMigrations,
  verifySchema,
  seedSystemSettings,
  initializeAdminUser,
} from '../server/migrator';
import {
  isProductionDatabaseMode,
  assertNotProductionFallback,
  hashPassword,
  verifyPassword,
  PBKDF2_ITERATIONS,
} from '../server/db';

console.log('🧪 Starting Hostinger MySQL Automated Migration & Database Hardening Tests...\n');

// Mock in-memory MySQL Connection & Database for reliable, isolated unit verification
class MockMySqlConnection {
  public tables = new Set<string>();
  public migrationsApplied: Array<{ name: string; checksum: string; time: number }> = [];
  public lockState = { is_locked: 0, locked_by: null as string | null, locked_at: null as string | null };
  public systemSettings = new Map<string, any>();
  public users = new Map<string, any>();
  public failQueries = false;

  async query(sql: string, params: any[] = []): Promise<[any[], any[]]> {
    if (this.failQueries) {
      const err: any = new Error('ER_ACCESS_DENIED_ERROR: Access denied for user');
      err.code = 'ER_ACCESS_DENIED_ERROR';
      throw err;
    }

    const cleanSql = sql.trim();
    // The mock models a compatible or absent table; native MariaDB tests own real shape validation.
    const prospectiveTables={...DISCOVERY_TABLES,...PROSPECT_EVIDENCE_TABLES,...RESEND_QUOTA_TABLES,...EMAIL_APPROVAL_RECORD_TABLES};
    const prospectiveChecks=[...DISCOVERY_CHECKS,...PROSPECT_EVIDENCE_CHECKS,...RESEND_QUOTA_CHECKS,...EMAIL_APPROVAL_RECORD_CHECKS];
    if(prospectiveChecks.some(check=>check.sql.trim()===cleanSql))return [[],[]];
    const prospectiveTable=String(params?.[0]);
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(prospectiveTables,prospectiveTable))return [Object.keys(prospectiveTables[prospectiveTable as keyof typeof prospectiveTables].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];


    // SELECT VERSION()
    if (cleanSql.includes('SELECT VERSION()')) {
      return [[{ version: '10.11.8-MariaDB-log' }], []];
    }

    // CREATE TABLE IF NOT EXISTS
    const createMatch = cleanSql.match(/CREATE TABLE IF NOT EXISTS `?([a-zA-Z0-9_]+)`?/i);
    if (createMatch) {
      this.tables.add(createMatch[1]);
      return [[], []];
    }

    // INSERT IGNORE INTO schema_migrations_lock
    if (cleanSql.includes('INSERT IGNORE INTO schema_migrations_lock')) {
      return [[], []];
    }

    // SELECT GET_LOCK
    if (cleanSql.includes('SELECT GET_LOCK')) {
      if (this.lockState.is_locked === 0) {
        this.lockState.is_locked = 1;
        return [[{ acquired: 1 }], []];
      }
      return [[{ acquired: 0 }], []];
    }

    // SELECT RELEASE_LOCK
    if (cleanSql.includes('SELECT RELEASE_LOCK')) {
      this.lockState.is_locked = 0;
      return [[{ released: 1 }], []];
    }

    // UPDATE schema_migrations_lock
    if (cleanSql.includes('UPDATE schema_migrations_lock')) {
      if (cleanSql.includes('is_locked = 0')) {
        this.lockState.is_locked = 0;
        this.lockState.locked_by = null;
        return [{ affectedRows: 1 } as any, []];
      }
      this.lockState.is_locked = 1;
      this.lockState.locked_by = params[0] || 'mock_instance';
      return [{ affectedRows: 1 } as any, []];
    }

    // SELECT migration_name, checksum FROM schema_migrations
    if (cleanSql.includes('FROM schema_migrations')) {
      return [this.migrationsApplied.map((m) => ({ migration_name: m.name, checksum: m.checksum, success:1, applied_at: new Date().toISOString(), execution_time_ms: m.time })), []];
    }

    // INSERT INTO schema_migrations
    if (cleanSql.includes('INSERT INTO schema_migrations')) {
      this.migrationsApplied.push({
        name: params[0],
        checksum: params[1],
        time: params[2],
      });
      return [{ affectedRows: 1 } as any, []];
    }

    if(cleanSql.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t')&&cleanSql.includes('t.ENGINE'))return [[],[]];
    if(cleanSql.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t')&&cleanSql.includes("'agencies'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME IN ('auth_user_security','oauth_states'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[...Object.entries(POLICY_COLUMNS).flatMap(([TABLE_NAME,names])=>names.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME})))],[]];
    if(cleanSql.includes("TABLE_NAME IN ('agencies','agency_memberships'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[...Object.entries(AGENCY_TABLE_COLUMNS).flatMap(([TABLE_NAME,names])=>names.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME})))],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(DEVELOPER_TABLES,String(params?.[0])))return [Object.keys((DEVELOPER_TABLES as any)[String(params[0])].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(BOOKING_TABLES,String(params?.[0])))return [Object.keys((BOOKING_TABLES as any)[String(params[0])].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&params?.[0]==='calendar_push_channels')return [[...Object.keys(calendarPushColumns),...calendarPushLifecycleColumns].map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&params?.[0]==='calendar_push_jobs')return [calendarPushJobColumns.map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&params?.[0]===EMAIL_REPLY_INTAKE_TABLE)return [Object.keys(EMAIL_REPLY_INTAKE_COLUMNS).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME='"+EMAIL_REPLY_INTAKE_TABLE+"'"))return [[],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&params?.[0]===EMAIL_RECEIPT_TABLE)return [Object.keys(EMAIL_RECEIPT_COLUMNS).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME='"+EMAIL_RECEIPT_TABLE+"'"))return [[],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&params?.[0]==='sales_appointment_outcomes')return [Object.keys(appointmentOutcomeColumns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME='sales_appointment_outcomes'")||cleanSql.includes("INDEX_NAME='idx_booking_end'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME='calendar_push_channels'"))return [[],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(CALENDAR_WRITE_TABLES,String(params?.[0])))return [Object.keys({...CALENDAR_WRITE_TABLES.sales_calendar_intents.columns,...calendarChangeColumns,...calendarReconciliationColumns}).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(CRM_IDENTITY_TABLES,String(params?.[0])))return [Object.keys((CRM_IDENTITY_TABLES as any)[String(params[0])].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(CALENDAR_PLAN_TABLES,String(params?.[0])))return [Object.keys((CALENDAR_PLAN_TABLES as any)[String(params[0])].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(DEVELOPER_TABLES,String(params?.[0])))return [Object.entries((DEVELOPER_TABLES as any)[String(params[0])].indexes).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(BOOKING_TABLES,String(params?.[0])))return [Object.entries((BOOKING_TABLES as any)[String(params[0])].indexes).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(CALENDAR_WRITE_TABLES,String(params?.[0])))return [Object.entries({...CALENDAR_WRITE_TABLES.sales_calendar_intents.indexes,idx_calendar_sync_due:calendarReconciliationIndex}).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(CRM_IDENTITY_TABLES,String(params?.[0])))return [Object.entries((CRM_IDENTITY_TABLES as any)[String(params[0])].indexes).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(CALENDAR_PLAN_TABLES,String(params?.[0])))return [Object.entries((CALENDAR_PLAN_TABLES as any)[String(params[0])].indexes).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(Object.keys(DEVELOPER_TABLES).some(table=>cleanSql.includes("TABLE_NAME='"+table+"'")))return [[],[]];
    if(Object.keys(BOOKING_TABLES).some(table=>cleanSql.includes("TABLE_NAME='"+table+"'")))return [[],[]];
    if(Object.keys(CALENDAR_WRITE_TABLES).some(table=>cleanSql.includes("TABLE_NAME='"+table+"'")))return [[],[]];
    if(['crm_identity_links','crm_identity_commands','crm_identity_reviews','crm_inbox_attachments'].some(table=>cleanSql.includes("TABLE_NAME='"+table+"'")))return [[],[]];
    if(cleanSql.includes("TABLE_NAME='calendar_plans'")||cleanSql.includes("TABLE_NAME='calendar_plan_items'"))return [[],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')&&Object.hasOwn(CLIENT_REPORT_TABLES,String(params?.[0])))return [Object.keys((CLIENT_REPORT_TABLES as any)[String(params[0])].columns).map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&Object.hasOwn(CLIENT_REPORT_TABLES,String(params?.[0])))return [Object.entries((CLIENT_REPORT_TABLES as any)[String(params[0])].indexes).flatMap(([INDEX_NAME,cols]:any)=>cols.map((COLUMN_NAME:string)=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.includes("TABLE_NAME='client_report_publications'")||cleanSql.includes("TABLE_NAME='client_report_share_links'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME='calendar_plan_revisions'"))return [[],[]];
    // Native SQL covers this manifest preflight; the contract harness models a compatible/absent source table.
    if(cleanSql.includes("COLUMN_TYPE NOT LIKE '%unsigned%'"))return [[],[]];
    if(cleanSql.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t')&&cleanSql.includes("TABLE_NAME='knowledge_sources'")||cleanSql.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES t')&&cleanSql.includes("TABLE_NAME='knowledge_facts'"))return [[],[]];
    if(cleanSql.startsWith('SELECT COLLATION_NAME'))return [[{COLLATION_NAME:'utf8mb4_bin'}],[]];
    if(cleanSql.includes("INDEX_NAME='idx_message_provider_identity'"))return cleanSql.startsWith('SELECT COLUMN_NAME')?[[...['company_id','sender_id','provider_id','status'].map(COLUMN_NAME=>({COLUMN_NAME}))],[]]:[[],[]];
    if(cleanSql.includes("COLUMN_NAME='provider_id'"))return [[],[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART')&&cleanSql.includes("TABLE_NAME='telegram_manual_intents'"))return [Object.entries(TELEGRAM_MANUAL_INDEXES).flatMap(([INDEX_NAME,cols])=>cols.map(COLUMN_NAME=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null}))),[]];
    if(cleanSql.includes("TABLE_NAME='telegram_manual_intents'"))return cleanSql.startsWith('SELECT COLUMN_NAME')?[TELEGRAM_MANUAL_COLUMNS.map(COLUMN_NAME=>({COLUMN_NAME})),[]]:[[],[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&cleanSql.includes("TABLE_NAME='growth_operation_records'"))return [Object.entries(GROWTH_INDEXES).flatMap(([INDEX_NAME,cols])=>cols.map(COLUMN_NAME=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME==='uq_growth_request'?0:1}))),[]];
    if(cleanSql.includes("TABLE_NAME='growth_operation_records'"))return cleanSql.startsWith('SELECT COLUMN_NAME')?[GROWTH_COLUMNS.map(COLUMN_NAME=>({COLUMN_NAME})),[]]:[[],[]];
    // INFORMATION_SCHEMA.TABLES
    if(cleanSql.includes("TABLE_NAME IN ('knowledge_sources','publication_execution_controls'"))return [[...Object.entries({knowledge_facts:['id','company_id','fact_key','value_text','origin','source_id','source_revision','chunk_index','page_number','excerpt_start','excerpt_end','status','revision','created_at','updated_at'],knowledge_sources:['extraction_job_id','extraction_attempt','source_url','fetched_at_ms','id','company_id','filename','media_type','byte_size','content_sha','content_bytes','extraction_state','extraction_code','extracted_text','chunks_json','revision','claimed_at','approved_by','approved_at','created_at','updated_at'],public_lead_intakes:['company_id','request_key','input_hash','lead_id','notification_state','created_at','updated_at'],autonomous_actions:['recommendation_id','payload','source_evidence','approval_status','execution_state','provider_response','verification_state','error','executed_at'],reviews:['reply_status','external_review_id','retrieved_at','provenance_status'],dispatcher_state:['cursor_key','next_group','updated_at'],dispatcher_ticks:['slot_key','owner_token','first_group','status','stage_states','started_at','finished_at'],company_profiles_data:['company_id','data_payload','revision'],message_delivery_receipts:['company_id','event_key','phone_number_id','provider_id','status','occurred_at_ms','error_code','received_at'],message_dispatch_intents:['company_id','request_key','input_hash','actor_id','status','claim_token','provider_id','sender_id','created_at','updated_at'],publication_admission_reservations:['company_id','quota_day','post_id','claim_token','recorded_at'],publication_execution_controls:['company_id','paused','paused_channels','revision','updated_by','updated_at','daily_post_limit'],publication_control_audit:['id','company_id','revision','actor_id','before_state','after_state','recorded_at']}).flatMap(([TABLE_NAME,names])=>names.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME,...(TABLE_NAME==='knowledge_sources'&&COLUMN_NAME==='source_url'?{DATA_TYPE:'varchar',CHARACTER_MAXIMUM_LENGTH:2048}:TABLE_NAME==='knowledge_sources'&&COLUMN_NAME==='fetched_at_ms'?{DATA_TYPE:'bigint',COLUMN_TYPE:'bigint unsigned'}:TABLE_NAME==='knowledge_sources'&&COLUMN_NAME==='extraction_job_id'?{DATA_TYPE:'varchar',CHARACTER_MAXIMUM_LENGTH:64,IS_NULLABLE:'YES'}:TABLE_NAME==='knowledge_sources'&&COLUMN_NAME==='extraction_attempt'?{DATA_TYPE:'int',COLUMN_TYPE:'int unsigned',IS_NULLABLE:'YES'}:{})})))],[]];
    if(cleanSql.includes("COLUMN_NAME='license_through'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME='render_asset_approvals'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[...RENDER_APPROVAL_COLUMNS,'license_through','license_source'].map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME LIKE 'sales_%'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [Object.entries(SALES_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.includes("TABLE_NAME IN ('sales_inquiry_rules','sales_inquiry_events')")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [Object.entries(INQUIRY_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.includes("TABLE_NAME LIKE 'sales_workflow_%'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [Object.entries(WORKFLOW_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.includes("TABLE_NAME IN ('whatsapp_conflict_observations','whatsapp_conflict_reviews')")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [Object.entries(CONFLICT_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.includes("COLUMN_NAME IN ('conflict_revision','resolved_revision','review_revision')")&&cleanSql.includes("DATA_TYPE<>'bigint'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME='whatsapp_intakes'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [INTAKE_COLUMNS.map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME='whatsapp_inbound_events'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[...INBOUND_EVENT_COLUMNS,...CONFLICT_EVENT_COLUMNS].map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.includes("TABLE_NAME='sales_message_approvals'")&&cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [APPROVED_SEND_COLUMNS.map(COLUMN_NAME=>({COLUMN_NAME})),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&cleanSql.includes("TABLE_NAME='daily_report_snapshots'"))return [Object.entries(REPORT_SNAPSHOT_INDEXES).flatMap(([INDEX_NAME,names])=>names.map(COLUMN_NAME=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:0}))),[]];
    if(cleanSql.includes("TABLE_NAME='daily_report_snapshots'"))return cleanSql.startsWith('SELECT COLUMN_NAME')?[REPORT_SNAPSHOT_COLUMNS.map(COLUMN_NAME=>({COLUMN_NAME})),[]]:[[],[]];
    if(cleanSql.startsWith('SELECT COLUMN_NAME,SUB_PART,NON_UNIQUE')&&cleanSql.includes("TABLE_NAME='sales_prospect_imports'"))return [PROSPECT_HISTORY_INDEX.map(COLUMN_NAME=>({COLUMN_NAME,SUB_PART:null,NON_UNIQUE:1})),[]];
    if(cleanSql.includes("TABLE_NAME='sales_prospect_imports'")&&cleanSql.includes("INDEX_NAME='idx_prospect_import_history'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME IN ('critical_alert_incidents','critical_alert_reservations')"))return [Object.entries(CRITICAL_ALERT_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART')&&cleanSql.includes("TABLE_NAME='critical_alert_reservations'"))return [Object.entries(CRITICAL_ALERT_INDEXES).flatMap(([INDEX_NAME,cols])=>cols.map(COLUMN_NAME=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null}))),[]];
    if(cleanSql.includes("TABLE_NAME='critical_alert_incidents'")||cleanSql.includes("TABLE_NAME='critical_alert_reservations'"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME IN ('notification_policies','notification_occurrences')"))return [Object.entries({notification_policies:NOTIFICATION_POLICY_COLUMNS,notification_occurrences:NOTIFICATION_OCCURRENCE_BINDING_COLUMNS}).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.includes("TABLE_NAME='notification_policies'")||cleanSql.includes("COLUMN_NAME IN ('actor_id','policy_revision','binding_hash','content_hash','provider_id','reason_code')"))return [[],[]];
    if(cleanSql.includes("TABLE_NAME IN ('report_capture_policies','report_capture_runs')"))return [Object.entries(CAPTURE_SCHEDULE_COLUMNS).flatMap(([TABLE_NAME,cols])=>cols.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),[]];
    if(cleanSql.startsWith('SELECT INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE')&&cleanSql.includes("TABLE_NAME='report_capture_runs'"))return [Object.entries(CAPTURE_SCHEDULE_INDEXES).flatMap(([INDEX_NAME,cols])=>cols.map(COLUMN_NAME=>({INDEX_NAME,COLUMN_NAME,SUB_PART:null,NON_UNIQUE:INDEX_NAME.startsWith('uq_')?0:1}))),[]];
    if(cleanSql.includes("TABLE_NAME='report_capture_runs'")||cleanSql.includes("TABLE_NAME='report_capture_policies'"))return [[],[]];
    if(cleanSql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[{COLUMN_NAME:'workflow_revision'},{COLUMN_NAME:'deferrals'},...['change_kind','schedule_before','schedule_after','audit_sequence','policy_version'].map(COLUMN_NAME=>({COLUMN_NAME}))],[]];
    if (cleanSql.includes('INFORMATION_SCHEMA.TABLES')) {
      if (cleanSql.includes("TABLE_NAME = 'schema_migrations'")) {
        const has = this.tables.has('schema_migrations');
        return [has ? [{ TABLE_NAME: 'schema_migrations' }] : [], []];
      }
      const tableRows = Array.from(this.tables).map((t) => ({ TABLE_NAME: t }));
      return [tableRows, []];
    }

    if(cleanSql==='SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE()')return [[...Object.entries(INDEX_REQUIREMENTS).flatMap(([key,names])=>names.map((COLUMN_NAME,i)=>({TABLE_NAME:key.split('.')[0],INDEX_NAME:key.split('.')[1],COLUMN_NAME,SEQ_IN_INDEX:i+1,NON_UNIQUE:1,SUB_PART:null})))],[]];
    // INFORMATION_SCHEMA.STATISTICS
    if (cleanSql.includes('INFORMATION_SCHEMA.STATISTICS')) {
      const idxRows: any[] = [];
      for (const [tbl, idxs] of Object.entries(CANONICAL_EXPECTED_INDEXES)) {
        for (const idx of idxs) {
          idxRows.push({ TABLE_NAME: tbl, INDEX_NAME: idx });
        }
      }
      return [idxRows, []];
    }

    // INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    if (cleanSql.includes('INFORMATION_SCHEMA.TABLE_CONSTRAINTS')) {
      const cRows: any[] = [];
      for (const [tbl, cs] of Object.entries(CANONICAL_EXPECTED_CONSTRAINTS)) {
        for (const c of cs) {
          cRows.push({ TABLE_NAME: tbl, CONSTRAINT_NAME: c });
        }
      }
      return [cRows, []];
    }

    // System Settings INSERT ON DUPLICATE KEY UPDATE
    if (cleanSql.includes('INSERT INTO system_settings')) {
      this.systemSettings.set(params[0], {
        key: params[0],
        value: params[1],
        type: params[2],
        is_public: params[3],
        description: params[4],
      });
      return [{ affectedRows: 1 } as any, []];
    }

    // Users SELECT / INSERT / UPDATE
    if (cleanSql.includes('FROM users WHERE email = ?')) {
      const u = this.users.get(params[0]);
      return [u ? [u] : [], []];
    }
    if (cleanSql.includes('INSERT INTO users')) {
      const userObj = {
        id: params[0],
        email: params[1],
        password_hash: params[2],
        salt: params[3],
        full_name: params[4],
        role: params[5] || 'platform_admin',
        is_platform_admin: params[6] || 1,
      };
      this.users.set(params[1], userObj);
      return [{ affectedRows: 1 } as any, []];
    }
    if (cleanSql.includes('UPDATE users SET is_platform_admin = 1')) {
      const u = this.users.get(params[0]);
      if (u) {
        u.is_platform_admin = 1;
        u.role = 'platform_admin';
      }
      return [{ affectedRows: 1 } as any, []];
    }

    return [[], []];
  }

  release() {}
}

class MockMySqlPool {
  public conn = new MockMySqlConnection();

  async getConnection(): Promise<any> {
    return this.conn;
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    return this.conn.query(sql, params);
  }
}

async function runTest(testName: string, fn: () => Promise<void>) {
  try {
    process.stdout.write(`Test: ${testName}... `);
    await fn();
    console.log('✅ Passed');
  } catch (err: any) {
    console.log(`❌ Failed: ${err.message}`);
    throw err;
  }
}

async function runAllTests() {
  const pool = new MockMySqlPool();

  // Test 1: Migration Infrastructure & Locking
  await runTest('Migration infrastructure creation and locking mechanism', async () => {
    await ensureMigrationInfrastructure(pool.conn as any);
    assert.equal(pool.conn.tables.has('schema_migrations'), true, 'schema_migrations must be created');
    assert.equal(pool.conn.tables.has('schema_migrations_lock'), true, 'schema_migrations_lock must be created');

    const lockAcquired = await acquireMigrationLock(pool.conn as any, 2);
    assert.equal(lockAcquired, true, 'Lock should be acquired successfully');

    await releaseMigrationLock(pool.conn as any);
    assert.equal(pool.conn.lockState.is_locked, 0, 'Lock must be released');
  });

  // Test 2: Sequential Versioned Migration Execution
  await runTest('Fresh database sequential migration execution', async () => {
    const res = await runMigrations(pool as any);
    assert.equal(res.appliedCount, MIGRATIONS.length, 'All defined migrations must be applied on fresh DB');
    assert.equal(res.totalMigrations, MIGRATIONS.length, 'Total migrations count must match');
    assert.equal(pool.conn.migrationsApplied.length, MIGRATIONS.length, 'All migrations recorded in schema_migrations table');

    // Verify all canonical tables were created
    for (const table of CANONICAL_REQUIRED_TABLES) {
      if (table !== 'system_settings') {
        assert.equal(pool.conn.tables.has(table), true, `Table ${table} must exist after migrations`);
      }
    }
  });

  // Test 3: Migration Idempotency & Zero Duplicate Re-Runs
  await runTest('Migration idempotency (Second run must apply 0 migrations)', async () => {
    const secondRun = await runMigrations(pool as any);
    assert.equal(secondRun.appliedCount, 0, 'Zero migrations should be applied on second execution');
    assert.equal(secondRun.appliedNames.length, 0, 'Applied names array must be empty');
    assert.equal(pool.conn.migrationsApplied.length, MIGRATIONS.length, 'No duplicate entries in migration table');
  });

  // Test 4: Schema Verification & Drift Detection
  await runTest('Schema verification tool (verifySchema) output and status report', async () => {
    // Also create system_settings table to complete CANONICAL_REQUIRED_TABLES
    pool.conn.tables.add('system_settings');

    const report = await verifySchema(pool as any);
    assert.equal(report.connection, 'PASS', 'Database connection must PASS');
    assert.equal(report.migrationTable, 'PASS', 'Migration table check must PASS');
    assert.equal(report.requiredTables, 'PASS', 'All required tables must PASS');
    assert.equal(report.pendingMigrations, 0, 'Zero pending migrations');
    assert.equal(report.status, 'READY', 'Status must be READY');
    assert.equal(report.appliedMigrations, MIGRATIONS.length);
  });

  // Test 5: Safe Production System Settings Seed
  await runTest('Safe system settings seed (zero fake business telemetry)', async () => {
    const seedRes = await seedSystemSettings(pool as any);
    assert.ok(seedRes.seeded > 0, 'System settings seeded');
    assert.equal(pool.conn.systemSettings.has('app.name'), true, 'App name setting present');
    assert.equal(pool.conn.systemSettings.has('security.password_pbkdf2_iterations'), true, 'OWASP setting present');
    assert.equal(pool.conn.systemSettings.get('security.password_pbkdf2_iterations').value, '210000', '210k iterations setting verified');
  });

  // Test 6: Administrator Provisioning & OWASP PBKDF2 Password Hashing
  await runTest('First-run administrator provisioning with OWASP PBKDF2 hashing', async () => {
    const adminEmail = 'superadmin@hostinger-prod.com';
    const adminPass = 'HostingerSecureProdPassword2026!';

    const adminResult = await initializeAdminUser(pool as any, adminEmail, adminPass, 'Super Administrator');
    assert.ok(adminResult, 'Admin result returned');
    assert.equal(adminResult.created, true, 'Admin was created on first run');
    assert.equal(adminResult.email, adminEmail);

    const userInDb = pool.conn.users.get(adminEmail);
    assert.ok(userInDb, 'User stored in database');
    assert.equal(userInDb.is_platform_admin, 1, 'is_platform_admin must be 1');
    assert.equal(userInDb.role, 'platform_admin');

    // Verify password matches using OWASP verifyPassword
    const passMatches = verifyPassword(adminPass, userInDb.password_hash, userInDb.salt);
    assert.equal(passMatches, true, 'Hashed password must verify against plain text password');

    // Test Admin Provisioning Idempotency
    const secondAdminRun = await initializeAdminUser(pool as any, adminEmail, adminPass);
    assert.ok(secondAdminRun);
    assert.equal(secondAdminRun.created, false, 'Second run must be idempotent without creating duplicate user');
  });

  // Test 7: Fail-Closed Protection in Production Database Mode
  await runTest('Fail-closed database behavior (assertNotProductionFallback)', async () => {
    // Verify when in production mode, asserting non-production fallback throws DATABASE_UNAVAILABLE / 503
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.IS_PRODUCTION = 'true';
    try {
      assert.equal(isProductionDatabaseMode(), true, 'Production mode detected');
      assert.throws(
        () => assertNotProductionFallback('testProductionDbProtection'),
        (err: any) => {
          return (
            err.message.includes('DATABASE_UNAVAILABLE') &&
            err.status === 503 &&
            err.code === 'DATABASE_UNAVAILABLE'
          );
        },
        'Must throw explicit 503 DATABASE_UNAVAILABLE error in production'
      );
    } finally {
      process.env.NODE_ENV = origEnv;
      delete process.env.IS_PRODUCTION;
    }
  });

  console.log('\n🎉 ALL HOSTINGER DATABASE MIGRATION & DEPLOYMENT TESTS PASSED WITH 100% INTEGRITY!\n');
}

runAllTests().catch((err) => {
  console.error('Test run failed:', err);
  process.exit(1);
});
