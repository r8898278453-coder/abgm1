import crypto from 'node:crypto';
import {isProductionDatabaseMode} from './databasePool';
import {isIntegrationSecret} from '../../shared/integrationCredentials';

// Authenticated Encryption at Rest for Provider Credentials (AES-256-GCM with key-rotation versioning)
function getCredentialEncryptionSecret(): string {
  const secret = process.env.CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    if (isProductionDatabaseMode()) {
      throw new Error('FATAL_SECURITY_ERROR: CREDENTIAL_ENCRYPTION_KEY or AUTH_SECRET is strictly mandatory in production mode.');
    }
    return 'localpulse_default_sec_enc_key_32b_aes256gcm';
  }
  return secret;
}

const CRED_ENC_KEY = crypto.createHash('sha256').update(getCredentialEncryptionSecret()).digest();

export function encryptCredential(plainText: string): string {
  if (!plainText || typeof plainText !== 'string') return '';
  if (plainText.startsWith('enc:v1:')) return plainText; // already encrypted
  const iv = crypto.randomBytes(12); // 12-byte IV for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', CRED_ENC_KEY, iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return `enc:v1:${iv.toString('hex')}:${tag}:${encrypted}`;
}

function previousCredentialKeys():Buffer[]{const raw=process.env.CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS;if(!raw)return[];let values:unknown;try{values=JSON.parse(raw);}catch{throw new Error('Credential rotation configuration invalid');}if(!Array.isArray(values)||values.length>3||values.some(v=>typeof v!=='string'||v.length<16))throw new Error('Credential rotation configuration invalid');return values.map(value=>crypto.createHash('sha256').update(value).digest());}
export function decryptCredential(cipherText:string):string{
 if(!cipherText||typeof cipherText!=='string')return'';if(!cipherText.startsWith('enc:v1:'))return cipherText.startsWith('enc:')?'':cipherText;const parts=cipherText.split(':');if(parts.length!==5)return'';const [,,ivHex,tagHex,encryptedHex]=parts;if(!/^[a-f0-9]{24}$/.test(ivHex)||!/^[a-f0-9]{32}$/.test(tagHex)||!/^([a-f0-9]{2})*$/.test(encryptedHex))return'';
 for(const key of [CRED_ENC_KEY,...previousCredentialKeys()]){try{const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(ivHex,'hex'));decipher.setAuthTag(Buffer.from(tagHex,'hex'));return decipher.update(encryptedHex,'hex','utf8')+decipher.final('utf8');}catch{}}
 return'';
}

export function encryptCredentialsObject(creds: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(creds)) {
    const lower = k.toLowerCase();
    const isSensitive=isIntegrationSecret(k);
    if (isSensitive && typeof v === 'string' && v.trim() && !v.includes('••••')) {
      result[k] = encryptCredential(v.trim());
    } else {
      result[k] = v;
    }
  }
  return result;
}

export function decryptCredentialsObject(creds: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(creds)) {
    if (typeof v === 'string' && (v.startsWith('enc:v1:') || v.startsWith('enc:') && isIntegrationSecret(k))) {
      result[k] = decryptCredential(v);
    } else {
      result[k] = v;
    }
  }
  return result;
}

/** Explicit re-seal of an authenticated legacy envelope using the active key.
 * Never treat unencrypted input, unknown versions or failed authentication as a successful rotation.
 * Callers must persist the result with their existing credential snapshot fence.
 */
export function rotateCredentialEnvelope(cipherText:string):string{
 if(typeof cipherText!=='string'||!cipherText.startsWith('enc:v1:'))throw new Error('Credential rotation source invalid');
 const plain=decryptCredential(cipherText);
 if(!plain||plain.startsWith('enc:v1:'))throw new Error('Credential rotation source unreadable');
 return encryptCredential(plain);
}
