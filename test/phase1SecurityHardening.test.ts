import { createPostSchema } from '../server/validation';
import { resolveAuthSecret, generateAuthToken, verifyAuthToken } from '../server/auth';
import {
  saveCompanyIntegration,
  getCompanyIntegrations,
  getCompanyIntegration,
} from '../server/db';
import { verifyWhatsAppWebhookSignature } from '../server/metaWhatsAppService';
import { isOriginAllowed } from '../server/security';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

async function runPhase1SecurityTests() {
  console.log('🧪 Starting Phase 1 Security & Tenant Isolation Tests...\n');

  // =========================================================================
  // TEST 1: AUTH SECRET Fail-Fast in Production
  // =========================================================================
  console.log('Test 1: Missing AUTH_SECRET in production fails fast');
  const origNodeEnv = process.env.NODE_ENV;
  const origAuthSecret = process.env.AUTH_SECRET;
  const origJwtSecret = process.env.JWT_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SECRET;
    delete process.env.JWT_SECRET;

    let threw = false;
    try {
      resolveAuthSecret();
    } catch (err: any) {
      threw = true;
      assert(
        err.message.includes('FATAL_SECURITY_ERROR'),
        'Must throw FATAL_SECURITY_ERROR on missing auth secret'
      );
    }
    assert(threw, 'Must throw error when secret is missing in production');
    console.log('  ✅ Test 1 Passed: Missing AUTH_SECRET triggers FATAL_SECURITY_ERROR in production.');
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origAuthSecret) process.env.AUTH_SECRET = origAuthSecret;
    if (origJwtSecret) process.env.JWT_SECRET = origJwtSecret;
  }

  // =========================================================================
  // TEST 2: Insecure / Short Secret in Production Fails Fast
  // =========================================================================
  console.log('Test 2: Short/insecure AUTH_SECRET in production fails fast');
  try {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'short';
    delete process.env.JWT_SECRET;

    let threw = false;
    try {
      resolveAuthSecret();
    } catch (err: any) {
      threw = true;
      assert(
        err.message.includes('FATAL_SECURITY_ERROR'),
        'Must throw FATAL_SECURITY_ERROR on short secret'
      );
    }
    assert(threw, 'Must reject short secrets (< 16 chars) in production');
    console.log('  ✅ Test 2 Passed: Short secrets strictly rejected in production.');
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origAuthSecret) process.env.AUTH_SECRET = origAuthSecret;
    if (origJwtSecret) process.env.JWT_SECRET = origJwtSecret;
  }

  // =========================================================================
  // TEST 3: Cryptographic Token Signing and Constant-Time Verification
  // =========================================================================
  console.log('Test 3: Token signing & tampering detection');
  try {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'super-strong-production-secret-key-9999!';

    const token = generateAuthToken({
      id: 'usr_sec_audit',
      email: 'security@example.com',
      role: 'owner',
    });
    assert(typeof token === 'string' && token.split('.').length === 3, 'Valid JWT structure generated');

    const decoded = verifyAuthToken(token);
    assert(decoded !== null, 'Token must verify successfully');
    assert(decoded?.sub === 'usr_sec_audit', 'Decoded sub matches');
    assert(decoded?.email === 'security@example.com', 'Decoded email matches');

    // Tampered token check
    const tampered = token.slice(0, -5) + 'xxxxx';
    const tamperedDecoded = verifyAuthToken(tampered);
    assert(tamperedDecoded === null, 'Tampered token must be rejected');
    console.log('  ✅ Test 3 Passed: JWT generation, claims, and anti-tampering verified.');
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origAuthSecret) process.env.AUTH_SECRET = origAuthSecret;
  }

  // =========================================================================
  // TEST 4: Integration Lifecycle — Never fake VERIFIED on save
  // =========================================================================
  console.log('Test 4: Integration credential save marks SAVED, never VERIFIED');
  const companyId = 'comp_phase1_tenant_audit';
  const provider = 'resend';

  await saveCompanyIntegration(companyId, provider, {
    status: 'saved',
    credentials: { apiKey: 're_audit_secret_key_12345' },
  });

  const integrations = await getCompanyIntegrations(companyId);
  const resend = integrations.find(i => i.provider === provider);
  assert(resend !== undefined, 'Saved integration must exist');
  assert(resend?.status === 'saved', 'Integration must be in SAVED state, not connected or verified');
  assert(resend?.status !== 'verified', 'Must NOT be marked verified on save');

  const storedRaw = await getCompanyIntegration(companyId, provider);
  assert(storedRaw?.credentials?.apiKey === 're_audit_secret_key_12345', 'Credentials correctly stored');
  console.log('  ✅ Test 4 Passed: Integration lifecycle strictly preserves SAVED status without fake verification.');

  // =========================================================================
  // TEST 5: Meta & WhatsApp Webhook Signature Enforcement in Production
  // =========================================================================
  console.log('Test 5: Webhook signature enforcement in production');
  const origMetaSecret = process.env.META_APP_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.META_APP_SECRET;

    const payload = JSON.stringify({ object: 'whatsapp_business_account' });
    const signature = 'sha256=abcdef1234567890';

    const resultWithoutSecret = verifyWhatsAppWebhookSignature({
      rawBody: payload,
      signature,
      appSecret: undefined,
      isProduction: true,
    });
    assert(resultWithoutSecret.isValid === false, 'Production webhook must reject when secret is unconfigured');

    const resultForged = verifyWhatsAppWebhookSignature({
      rawBody: payload,
      signature: 'sha256=forged_signature_0000000000',
      appSecret: 'meta_prod_app_secret_777',
      isProduction: true,
    });
    assert(resultForged.isValid === false, 'Production webhook must reject forged signature');
    console.log('  ✅ Test 5 Passed: Webhook signature verification strictly enforced in production.');
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origMetaSecret) process.env.META_APP_SECRET = origMetaSecret;
  }

  // =========================================================================
  // TEST 6: Production CORS Origin Validation & Hostinger Site Support
  // =========================================================================
  console.log('Test 6: Tightened CORS allowlist and explicit ALLOWED_ORIGINS Hostinger preview support');
  const origAllowedOrigins = process.env.ALLOWED_ORIGINS;
  try {
    delete process.env.ALLOWED_ORIGINS;
    assert(!isOriginAllowed('https://aqua-spider-820634.hostingersite.com'), 'Unlisted Hostinger preview domain must be rejected by default');
    assert(!isOriginAllowed('https://evil.hostingersite.com'), 'Arbitrary Hostinger subdomain must be rejected');
    assert(isOriginAllowed('https://bga.aaditechs.in'), 'Primary production domain must be allowed');
    assert(isOriginAllowed('https://aaditechs.in'), 'Apex domain must be allowed');
    assert(isOriginAllowed('https://tenant1.aaditechs.in'), 'Tenant subdomains must be allowed');
    assert(isOriginAllowed('http://localhost:3000'), 'Local development origin must be allowed');
    assert(isOriginAllowed('https://localhost'), 'Capacitor Android origin must be allowed');
    assert(isOriginAllowed('capacitor://localhost'), 'Capacitor iOS origin must be allowed');
    assert(!isOriginAllowed('https://evil-hacker.com'), 'Malicious external origin must be rejected');

    process.env.ALLOWED_ORIGINS = 'https://aqua-spider-820634.hostingersite.com';
    assert(isOriginAllowed('https://aqua-spider-820634.hostingersite.com'), 'Explicitly allowlisted Hostinger preview domain must be allowed');
    assert(!isOriginAllowed('https://evil.hostingersite.com'), 'Non-allowlisted Hostinger subdomain must remain rejected');
  } finally {
    if (origAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = origAllowedOrigins;
  }
  console.log('  ✅ Test 6 Passed: Tightened CORS allowlist and explicit ALLOWED_ORIGINS properly validated.');

  const validated = createPostSchema.parse({
    companyId: 'workspace_2', campaignId: 'campaign_1',
    caption: 'Regression post', platforms: ['instagram', 'facebook'],
    scheduledDate: '2026-12-20', time_slot: '5:30 PM',
    video_url: 'https://example.invalid/clip.mp4', cta: 'Learn more',
    reel_script: [{ scene: '1', visual: 'Demo', audio: 'Narration' }],
    status: 'draft',
  });
  assert(validated.companyId === 'workspace_2', 'Explicit workspace survives validation');
  assert(validated.campaignId === 'campaign_1', 'Campaign survives validation');
  assert(validated.platforms?.join(',') === 'instagram,facebook', 'Selected platforms survive validation');
  assert(validated.time_slot === '5:30 PM' && validated.scheduledDate === '2026-12-20', 'Schedule survives validation');
  assert(validated.video_url?.endsWith('clip.mp4') === true, 'Video survives validation');
  assert(validated.cta === 'Learn more' && validated.reel_script?.length === 1, 'Creative fields survive validation');
  assert(!createPostSchema.safeParse({ caption: 'Regression post', platforms: ['unsupported'] }).success, 'Unsupported platform rejected');
  assert(!createPostSchema.safeParse({ caption: 'Regression post', status: 'published' }).success, 'Direct published creation rejected');
  console.log('  ✅ Content validation preserves intended fields and rejects invalid states.');
  console.log('\n🎉 ALL PHASE 1 SECURITY & TENANT ISOLATION TESTS PASSED PERFECTLY!\n');
}

runPhase1SecurityTests().catch((err) => {
  console.error('Test run failed:', err);
  process.exit(1);
});
