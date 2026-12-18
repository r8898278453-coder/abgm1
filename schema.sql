-- ====================================================================
-- Aaditech BGA (bga.aaditechs.in) - Hostinger MySQL Production Schema
-- Import this file in Hostinger hPanel -> Databases -> phpMyAdmin
-- ====================================================================

SET FOREIGN_KEY_CHECKS=0;
SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+05:30";

-- --------------------------------------------------------
-- Table structure for `users` (Enterprise Authentication)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `users` (
  `id` varchar(64) NOT NULL,
  `email` varchar(191) NOT NULL UNIQUE,
  `password_hash` varchar(255) NOT NULL,
  `salt` varchar(64) NOT NULL,
  `full_name` varchar(128) NOT NULL,
  `role` varchar(32) DEFAULT 'owner',
  `is_platform_admin` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_email` (`email`),
  KEY `idx_user_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `password_reset_tokens` (Self-Service Recovery)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `password_reset_tokens` (
  `id` varchar(64) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_prt_token_hash` (`token_hash`),
  KEY `idx_prt_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `companies` (Multi-Tenant Management)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `companies` (
  `id` varchar(64) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `name` varchar(191) NOT NULL,
  `legal_name` varchar(191) DEFAULT NULL,
  `category` varchar(128) NOT NULL,
  `city` varchar(128) NOT NULL,
  `phone` varchar(64) DEFAULT NULL,
  `website` varchar(255) DEFAULT NULL,
  `google_place_id` varchar(128) DEFAULT NULL,
  `autopilot_enabled` tinyint(1) DEFAULT 0,
  `score` int(11) DEFAULT NULL,
  `rank_position` int(11) DEFAULT NULL,
  `public_form_token` varchar(64) DEFAULT NULL,
  `created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_comp_public_form_token` (`public_form_token`),
  KEY `idx_company_user` (`user_id`),
  KEY `idx_company_city` (`city`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `company_profiles_data`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `company_profiles_data` (
  `company_id` varchar(64) NOT NULL,
  `data_payload` longtext NOT NULL,
  `updated_at` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `leads` (Multi-Tenant Isolated CRM)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `leads` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) DEFAULT NULL,
  `name` varchar(128) NOT NULL,
  `company` varchar(128) DEFAULT NULL,
  `phone` varchar(64) NOT NULL,
  `email` varchar(191) DEFAULT NULL,
  `service` varchar(191) NOT NULL,
  `budget` varchar(64) DEFAULT NULL,
  `stage` varchar(32) NOT NULL DEFAULT 'new',
  `intent_score` int(11) DEFAULT NULL,
  `source` varchar(64) NOT NULL DEFAULT 'website',
  `notes` text DEFAULT NULL,
  `ai_suggested_reply` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_company_lead` (`company_id`),
  KEY `idx_phone` (`phone`),
  KEY `idx_stage` (`stage`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `reviews`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `reviews` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) DEFAULT NULL,
  `author` varchar(255) NOT NULL,
  `rating` int(11) DEFAULT NULL,
  `date` varchar(64) DEFAULT NULL,
  `relative_time` varchar(64) DEFAULT NULL,
  `content` text NOT NULL,
  `sentiment` varchar(32) DEFAULT NULL,
  `topic` varchar(128) DEFAULT NULL,
  `is_operational_issue` tinyint(1) NOT NULL DEFAULT 0,
  `replied` tinyint(1) NOT NULL DEFAULT 0,
  `reply_text` text DEFAULT NULL,
  `reply_date` varchar(64) DEFAULT NULL,
  `source` varchar(64) NOT NULL DEFAULT 'manual',
  `reply_status` varchar(32) DEFAULT NULL,
  `external_review_id` varchar(128) DEFAULT NULL,
  `retrieved_at` varchar(64) DEFAULT NULL,
  `provenance_status` varchar(32) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_company_review` (`company_id`),
  KEY `idx_rev_rating` (`rating`),
  KEY `idx_review_source` (`source`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `content_posts`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `content_posts` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) DEFAULT NULL,
  `campaign_id` varchar(64) DEFAULT NULL,
  `title` varchar(255) DEFAULT NULL,
  `type` varchar(64) DEFAULT 'offer',
  `platforms` text DEFAULT NULL,
  `channel` varchar(64) NOT NULL DEFAULT 'google',
  `headline` varchar(255) DEFAULT NULL,
  `caption` text NOT NULL,
  `cta` varchar(255) DEFAULT NULL,
  `image_url` text DEFAULT NULL,
  `video_url` text DEFAULT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'draft',
  `scheduled_date` varchar(64) DEFAULT NULL,
  `scheduled_time` varchar(64) NOT NULL,
  `time_slot` varchar(64) DEFAULT NULL,
  `hashtags` text DEFAULT NULL,
  `reel_script` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_company_post` (`company_id`),
  KEY `idx_post_campaign` (`company_id`, `campaign_id`),
  KEY `idx_cp_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `autonomous_actions`
-- --------------------------------------------------------
-- Legacy duplicate autonomous_actions definition removed; see canonical definition below.

-- --------------------------------------------------------
-- Table structure for table `company_integrations`
-- Stores per-tenant real API credentials and live connection verification states
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `company_integrations` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `provider` varchar(64) NOT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'not_configured',
  `credentials` text DEFAULT NULL,
  `config` text DEFAULT NULL,
  `last_tested_at` varchar(64) DEFAULT NULL,
  `last_error` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_company_provider` (`company_id`, `provider`),
  KEY `idx_comp_integ` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `business_profile`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `business_profile` (
  `id` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `category` varchar(255) NOT NULL,
  `address` text NOT NULL,
  `city` varchar(128) NOT NULL,
  `phone` varchar(64) NOT NULL,
  `email` varchar(255) NOT NULL,
  `website` varchar(255) NOT NULL,
  `whatsapp` varchar(64) NOT NULL,
  `services_json` json DEFAULT NULL,
  `settings_json` json DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `company_assets`
-- Stores logos, marketing photos, and brand media per company
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `company_assets` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `asset_type` enum('logo','photo') NOT NULL,
  `url` varchar(512) NOT NULL,
  `label` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_company_assets_comp` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `content_theme_history`
-- Tracks template and palette combinatorial rotation per company
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `content_theme_history` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `template_id` varchar(64) NOT NULL,
  `palette_id` varchar(64) NOT NULL,
  `used_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cth_company_used` (`company_id`, `used_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `invoices`
-- GST compliant invoices generated via Razorpay / direct billing
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `invoices` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `date` varchar(32) NOT NULL,
  `plan` varchar(128) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `gst_amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `total_amount` decimal(10,2) NOT NULL,
  `payment_method` varchar(128) NOT NULL DEFAULT 'UPI / Razorpay',
  `payment_id` varchar(128) DEFAULT NULL,
  `order_id` varchar(128) DEFAULT NULL,
  `payment_link_id` varchar(128) DEFAULT NULL,
  `customer_name` varchar(255) DEFAULT NULL,
  `customer_email` varchar(255) DEFAULT NULL,
  `customer_phone` varchar(64) DEFAULT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'Paid',
  `hsn_code` varchar(32) DEFAULT '998314',
  `pdf_url` varchar(512) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_invoices_company` (`company_id`),
  KEY `idx_invoices_payment` (`payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `subscriptions`
-- Multi-tenant subscription tiers and billing cycle management
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `subscriptions` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `plan_id` varchar(64) NOT NULL DEFAULT 'growth',
  `plan_name` varchar(128) NOT NULL DEFAULT 'Growth Tier',
  `status` varchar(32) NOT NULL DEFAULT 'active',
  `amount` decimal(10,2) NOT NULL DEFAULT 799.00,
  `billing_cycle` varchar(32) NOT NULL DEFAULT 'monthly',
  `current_period_start` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `current_period_end` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `razorpay_subscription_id` varchar(128) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_company_sub` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `custom_domains`
-- Static Hosting & Custom Domain Binding with DNS Verification
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `custom_domains` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `domain` varchar(255) NOT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'pending_verification',
  `ssl_status` varchar(32) NOT NULL DEFAULT 'provisioning',
  `cname_target` varchar(255) NOT NULL DEFAULT 'cname.bga.aaditechs.in',
  `a_record_target` varchar(64) NOT NULL DEFAULT '77.37.54.108',
  `dns_txt_record` varchar(255) DEFAULT NULL,
  `verified_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_company_domain` (`company_id`, `domain`),
  KEY `idx_domains_company` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `website_configs`
-- Storefront metadata, SEO, custom styling, and subpages
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `website_configs` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `subdomain` varchar(128) NOT NULL,
  `primary_color` varchar(32) NOT NULL DEFAULT '#4f46e5',
  `secondary_color` varchar(32) NOT NULL DEFAULT '#06b6d4',
  `tagline` varchar(255) DEFAULT NULL,
  `hero_title` varchar(255) DEFAULT NULL,
  `hero_subtitle` text DEFAULT NULL,
  `meta_description` text DEFAULT NULL,
  `keywords` text DEFAULT NULL,
  `google_analytics_id` varchar(64) DEFAULT NULL,
  `custom_header_html` text DEFAULT NULL,
  `enable_whatsapp_cta` tinyint(1) NOT NULL DEFAULT 1,
  `enable_direct_call_cta` tinyint(1) NOT NULL DEFAULT 1,
  `enable_inquiry_form` tinyint(1) NOT NULL DEFAULT 1,
  `pages_json` longtext DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_company_webconfig` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `publishing_records`
-- Immutable audit log & idempotency store for autonomous/manual publishing
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `publishing_records` (
  `id` varchar(64) NOT NULL,
  `post_id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `platform` varchar(64) NOT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'RETRYING',
  `provider_post_id` varchar(128) DEFAULT NULL,
  `attempt_count` int(11) NOT NULL DEFAULT 1,
  `max_attempts` int(11) NOT NULL DEFAULT 3,
  `error_type` varchar(64) DEFAULT NULL,
  `error_message` text DEFAULT NULL,
  `idempotency_key` varchar(128) NOT NULL,
  `published_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pub_post_plat` (`post_id`, `platform`),
  KEY `idx_pub_company` (`company_id`),
  KEY `idx_pub_idempotency` (`idempotency_key`),
  KEY `idx_pub_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `internal_campaigns`
-- Stores internal marketing initiatives, dates, channels, and planned budgets
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `internal_campaigns` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `objective` text NOT NULL,
  `status` enum('draft','active','paused','completed') NOT NULL DEFAULT 'active',
  `start_date` varchar(64) NOT NULL,
  `end_date` varchar(64) NOT NULL,
  `planned_budget` decimal(10,2) NOT NULL DEFAULT 0.00,
  `channels` text DEFAULT NULL,
  `external_campaign_id` varchar(128) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_int_camp_company` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for table `external_ad_campaigns`
-- Stores telemetry fetched directly from verified external ad providers (Meta Ads, Google Ads)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `external_ad_campaigns` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `internal_campaign_id` varchar(64) DEFAULT NULL,
  `provider` varchar(64) NOT NULL,
  `external_campaign_id` varchar(128) NOT NULL,
  `name` varchar(255) NOT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'UNKNOWN',
  `fetched_at` varchar(64) DEFAULT NULL,
  `spend` decimal(10,2) DEFAULT NULL,
  `impressions` bigint(20) DEFAULT NULL,
  `clicks` bigint(20) DEFAULT NULL,
  `conversions` bigint(20) DEFAULT NULL,
  `conversion_tracking_status` varchar(32) NOT NULL DEFAULT 'UNAVAILABLE',
  `revenue` decimal(10,2) DEFAULT NULL,
  `revenue_attribution_status` varchar(32) NOT NULL DEFAULT 'UNAVAILABLE',
  `roas` decimal(10,2) DEFAULT NULL,
  `raw_metrics_json` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_ext_camp_prov_id` (`company_id`, `provider`, `external_campaign_id`),
  KEY `idx_ext_camp_company` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `autonomous_recommendations`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `autonomous_recommendations` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `observation` text NOT NULL,
  `evidence_ids` text NOT NULL,
  `source` varchar(64) NOT NULL,
  `timestamp` varchar(64) NOT NULL,
  `recommended_action` text NOT NULL,
  `action_type` varchar(64) NOT NULL,
  `action_payload` longtext DEFAULT NULL,
  `affected_metric` varchar(128) NOT NULL,
  `confidence` int(11) NOT NULL DEFAULT 85,
  `risk` enum('low','medium','high') NOT NULL DEFAULT 'medium',
  `approval_requirement` enum('auto','required') NOT NULL DEFAULT 'required',
  `status` varchar(32) NOT NULL DEFAULT 'pending',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ar_company` (`company_id`),
  KEY `idx_ar_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `autonomous_actions`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `autonomous_actions` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `recommendation_id` varchar(64) DEFAULT NULL,
  `action_type` varchar(64) NOT NULL,
  `payload` longtext DEFAULT NULL,
  `source_evidence` longtext DEFAULT NULL,
  `approval_status` varchar(32) NOT NULL DEFAULT 'pending_approval',
  `execution_state` varchar(32) NOT NULL DEFAULT 'idle',
  `provider_response` longtext DEFAULT NULL,
  `verification_state` varchar(32) NOT NULL DEFAULT 'unverified',
  `error` text DEFAULT NULL,
  `executed_at` varchar(64) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_aa_company` (`company_id`),
  KEY `idx_aa_approval` (`approval_status`),
  KEY `idx_aa_execution` (`execution_state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `autonomous_audit_logs`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `autonomous_audit_logs` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `action_id` varchar(64) DEFAULT NULL,
  `actor` varchar(128) NOT NULL,
  `event_type` varchar(64) NOT NULL,
  `details` longtext DEFAULT NULL,
  `timestamp` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_aal_company` (`company_id`),
  KEY `idx_aal_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `job_queue` (Durable Background Tasks)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `job_queue` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `job_type` varchar(64) NOT NULL,
  `payload` longtext NOT NULL,
  `status` varchar(32) NOT NULL DEFAULT 'QUEUED',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `max_attempts` int(11) NOT NULL DEFAULT 3,
  `locked_at` timestamp NULL DEFAULT NULL,
  `locked_by` varchar(128) DEFAULT NULL,
  `idempotency_key` varchar(128) DEFAULT NULL,
  `result` longtext DEFAULT NULL,
  `error_message` text DEFAULT NULL,
  `scheduled_for` timestamp DEFAULT CURRENT_TIMESTAMP,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_jq_status_sched` (`status`, `scheduled_for`),
  KEY `idx_jq_company` (`company_id`),
  KEY `idx_jq_idempotency` (`idempotency_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `google_profile_cache`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `google_profile_cache` (
  `company_id` varchar(64) NOT NULL,
  `place_id` varchar(128) NOT NULL,
  `data_payload` longtext NOT NULL,
  `cached_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`company_id`),
  KEY `idx_gpc_comp` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `processed_webhook_events`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `processed_webhook_events` (
  `id` varchar(128) NOT NULL,
  `event_type` varchar(64) NOT NULL,
  `company_id` varchar(64) DEFAULT NULL,
  `created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pwe_company` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `rank_observations`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `rank_observations` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `keyword` varchar(191) NOT NULL,
  `latitude` decimal(10,7) NOT NULL,
  `longitude` decimal(10,7) NOT NULL,
  `grid_index` int(11) NOT NULL,
  `grid_label` varchar(128) DEFAULT NULL,
  `timestamp` timestamp DEFAULT CURRENT_TIMESTAMP,
  `provider` varchar(64) NOT NULL,
  `position` int(11) DEFAULT NULL,
  `status` varchar(32) NOT NULL,
  `source_evidence` text DEFAULT NULL,
  `top_competitors_json` longtext DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ro_comp_kw` (`company_id`, `keyword`),
  KEY `idx_ro_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `competitor_observations`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `competitor_observations` (
  `id` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `competitor_id` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `place_id` varchar(128) DEFAULT NULL,
  `address` varchar(512) DEFAULT NULL,
  `rating` decimal(3,2) DEFAULT NULL,
  `reviews_count` int(11) DEFAULT NULL,
  `photos_count` int(11) DEFAULT NULL,
  `posts_per_week` decimal(4,2) DEFAULT NULL,
  `rank_position` int(11) DEFAULT NULL,
  `provider` varchar(64) NOT NULL,
  `timestamp` timestamp DEFAULT CURRENT_TIMESTAMP,
  `status` varchar(32) NOT NULL,
  `raw_payload` longtext DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_co_comp_competitor` (`company_id`, `competitor_id`),
  KEY `idx_co_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `system_settings`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `system_settings` (
  `setting_key` varchar(128) NOT NULL,
  `setting_value` longtext NOT NULL,
  `setting_type` varchar(32) NOT NULL DEFAULT 'string',
  `is_public` tinyint(1) NOT NULL DEFAULT 0,
  `description` varchar(255) DEFAULT NULL,
  `updated_at` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `external_ad_sync_watermarks`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `external_ad_sync_watermarks` (
  `company_id` varchar(64) NOT NULL,
  `provider` varchar(64) NOT NULL,
  `fetched_at` varchar(64) NOT NULL,
  `campaign_count` int(10) unsigned NOT NULL,
  PRIMARY KEY (`company_id`, `provider`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `whatsapp_delivery_receipts`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `whatsapp_delivery_receipts` (
  `id` char(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `sender_id` varchar(64) NOT NULL,
  `message_id` varchar(512) NOT NULL,
  `recipient_id` varchar(32) NOT NULL,
  `delivery_status` varchar(16) NOT NULL,
  `status_rank` tinyint(3) unsigned NOT NULL,
  `provider_timestamp` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_wa_receipt_company` (`company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `autonomous_whatsapp_dispatch_claims`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `autonomous_whatsapp_dispatch_claims` (
  `company_id` varchar(64) NOT NULL,
  `lead_id` varchar(64) NOT NULL,
  `action_id` varchar(64) NOT NULL,
  `claimed_at` varchar(64) NOT NULL,
  PRIMARY KEY (`company_id`, `lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `whatsapp_service_windows`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `whatsapp_service_windows` (
  `company_id` varchar(64) NOT NULL,
  `sender_id` varchar(64) NOT NULL,
  `recipient_id` varchar(32) NOT NULL,
  `last_inbound_at` bigint(20) unsigned NOT NULL,
  `lead_id` varchar(64) NOT NULL,
  `opted_out` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`company_id`, `sender_id`, `recipient_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `schema_migrations`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `migration_name` varchar(191) NOT NULL,
  `checksum` varchar(64) NOT NULL,
  `applied_at` timestamp DEFAULT CURRENT_TIMESTAMP,
  `execution_time_ms` int(11) NOT NULL DEFAULT 0,
  `success` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_migration_name` (`migration_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `schema_migrations_lock`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `schema_migrations_lock` (
  `lock_id` varchar(64) NOT NULL,
  `is_locked` tinyint(1) NOT NULL DEFAULT 0,
  `locked_by` varchar(128) DEFAULT NULL,
  `locked_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`lock_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table structure for `google_oauth_states`
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `google_oauth_states` (
  `state_hash` varchar(64) NOT NULL,
  `company_id` varchar(64) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `nonce_hash` varchar(64) NOT NULL,
  `redirect_uri` varchar(512) NOT NULL,
  `expires_at_ms` bigint(20) unsigned NOT NULL,
  `consumed_at_ms` bigint(20) unsigned DEFAULT NULL,
  `created_at_ms` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`state_hash`),
  KEY `idx_gos_company_user` (`company_id`, `user_id`),
  KEY `idx_gos_expires` (`expires_at_ms`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

COMMIT;
SET FOREIGN_KEY_CHECKS=1;
