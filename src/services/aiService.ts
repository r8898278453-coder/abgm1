import { getStoredToken } from './authService';
import { API_BASE_URL } from '../config/apiConfig';

export interface ChatResponse {
  reply: string;
}

export interface ReviewReplyResponse {
  replyText: string;
}

export interface ContentGenerationResponse {
  success?: boolean;
  companyId?: string;
  provenance?: 'AI_DRAFT';
  sourceIds?: string[];
  headline?: string;
  caption?: string;
  callToAction?: string;
  hashtags?: string[];
  googlePostSnippet?: string;
  reelScript?: { scene: string; visual: string; audio: string }[];
  raw?: string;
}

function getAiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getStoredToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export async function askAiChat(params: {
  message: string;
  companyId?: string;
  context?: any;
  businessName?: string;
  category?: string;
  language?: string;
}): Promise<string> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/ai/chat`, {
      method: 'POST',
      headers: getAiHeaders(),
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 429) {
      const data = await res.json().catch(() => null);
      return data?.error || '⚠️ AI rate limit reached (max 20 requests/minute). Please wait a moment before sending more messages.';
    }

    if (res.status === 401) {
      return '🔒 Please sign in to your Aaditech account to use LocalPulse AI.';
    }

    if (res.ok) {
      const data: ChatResponse = await res.json();
      if (data.reply) return data.reply;
    }
  } catch {
    // Graceful fallback without noisy logs
  }
  return 'AI response unavailable. No action was executed and no business metrics were verified.';
}

export async function chatWithMarketingAgent(
  message: string,
  context?: { businessName?: string; category?: string; location?: string; companyId?: string }
): Promise<string> {
  return askAiChat({
    message,
    companyId: context?.companyId,
    businessName: context?.businessName,
    category: context?.category,
  });
}

export async function generateReviewReply(params: {
  companyId: string;
  reviewId: string;
  tone?: string;
  language?: string;
}): Promise<{ replyText: string; sourceIds: string[] }> {
  const res = await fetch(`${API_BASE_URL}/api/ai/reply-review`, {
    method: 'POST', headers: getAiHeaders(), body: JSON.stringify(params), signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success !== true || data.companyId !== params.companyId || data.reviewId !== params.reviewId ||
      data.provenance !== 'AI_DRAFT' || typeof data.replyText !== 'string' || !data.replyText.trim() || !Array.isArray(data.sourceIds))
    throw new Error(data?.error || 'AI reply draft unavailable');
  return { replyText: data.replyText, sourceIds: data.sourceIds };
}

export interface MarketingContentParams {
  companyId: string;
  businessName?: string;
  category?: string;
  contentType?: string;
  platform?: string;
  offer?: string;
  language?: string;
  website?: string;
  city?: string;
  targetAudience?: string;
  brandTone?: string;
  tagline?: string;
  preferredLanguage?: string;
}

export async function generateMarketingContent(params: MarketingContentParams): Promise<ContentGenerationResponse> {
  const res = await fetch(`${API_BASE_URL}/api/ai/generate-content`, {
    method: 'POST', headers: getAiHeaders(), body: JSON.stringify(params), signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success !== true || data.companyId !== params.companyId || data.provenance !== 'AI_DRAFT' ||
      !Array.isArray(data.sourceIds) || typeof data.headline !== 'string' || !data.headline.trim() ||
      typeof data.caption !== 'string' || !data.caption.trim() || typeof data.callToAction !== 'string' ||
      !Array.isArray(data.hashtags) || !Array.isArray(data.reelScript))
    throw new Error(data?.error || 'AI content draft unavailable');
  return data;
}

export interface KnowledgeQueryPayload { query: string; companyId: string; }
export interface KnowledgeQueryResult {
  success: boolean;
  answer: string;
  isGrounded: boolean;
  companyId?: string;
  status?: 'MATCH' | 'NO_MATCH';
  sources?: { id: string; label: string; excerpt: string }[];
  error?: string;
}

export async function queryKnowledgeBaseApi(params: KnowledgeQueryPayload): Promise<KnowledgeQueryResult> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/ai/knowledge/query`, {
      method: 'POST',
      headers: getAiHeaders(),
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(15000),
    });

    if (res.status === 401) {
      return {
        success: false,
        answer: '🔒 Please log in to your account to query the AI Knowledge Base.',
        isGrounded: false,
      };
    }

    if (res.status === 429) {
      return {
        success: false,
        answer: '⚠️ AI Rate Limit reached. Please wait a moment before running another fact-check query.',
        isGrounded: false,
      };
    }

    if (res.ok) {
      const result = await res.json();
      if (result.success === true && result.companyId === params.companyId &&
          typeof result.answer === 'string' && Array.isArray(result.sources) &&
          ((result.status === 'MATCH' && result.isGrounded === true && result.sources.length > 0) ||
           (result.status === 'NO_MATCH' && result.isGrounded === false && result.sources.length === 0))) return result;
      return { success: false, answer: 'Knowledge response could not be confirmed.', isGrounded: false };
    }
    const err = await res.json().catch(() => null);
    return {
      success: false,
      answer: err?.error || 'Failed to query knowledge base.',
      isGrounded: false,
    };
  } catch (err: any) {
    return {
      success: false,
      answer: err?.message || 'Network error while querying knowledge base.',
      isGrounded: false,
    };
  }
}

