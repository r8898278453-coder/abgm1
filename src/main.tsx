import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register WebMCP tools for in-browser agents (navigator.modelContext)
if (typeof window !== 'undefined' && !(window as any).__abga_webmcp_registered) {
  const readJsonSafely = async (res: Response) => {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  };

  try {
    const modelContext = (navigator as any)?.modelContext || (window as any)?.modelContext;
    if (modelContext && typeof modelContext.registerTool === 'function') {
      (window as any).__abga_webmcp_registered = true;

      modelContext.registerTool({
        name: 'get_business_growth_status',
        description: 'Fetch platform service health and readiness status for Aaditech BGA.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        execute: async () => {
          try {
            const res = await fetch('/api/health');
            const data = await readJsonSafely(res);
            if (!res.ok) {
              return { success: false, status: res.status, error: data?.error || `HTTP ${res.status}` };
            }
            return data;
          } catch (err: any) {
            return { success: false, error: String(err?.message || err) };
          }
        }
      });

      modelContext.registerTool({
        name: 'scan_local_seo_ranks',
        description: 'Trigger a 3x3 local geo-grid rank observation across Google Maps Local 3-Pack for a target keyword (requires authenticated session).',
        inputSchema: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: 'Target keyword' },
            companyId: { type: 'string', description: 'Target company ID' },
            city: { type: 'string', description: 'Optional city override' }
          },
          required: ['keyword', 'companyId']
        },
        execute: async (args: any) => {
          try {
            const companyId = typeof args?.companyId === 'string' ? args.companyId.trim() : '';
            const keyword = typeof args?.keyword === 'string' ? args.keyword.trim() : '';
            if (!companyId || !keyword) {
              return { success: false, status: 400, error: 'companyId and keyword are required.' };
            }
            const token = typeof localStorage !== 'undefined' ? localStorage.getItem('abga_auth_token') : null;
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (token) headers['Authorization'] = `Bearer ${token}`;
            const payload: Record<string, string> = { keyword };
            if (typeof args?.city === 'string' && args.city.trim()) payload.city = args.city.trim();
            const res = await fetch(`/api/companies/${encodeURIComponent(companyId)}/rank-radar/scan`, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload)
            });
            const data = await readJsonSafely(res);
            if (!res.ok) {
              return { success: false, status: res.status, error: data?.error || `HTTP ${res.status}` };
            }
            return data;
          } catch (err: any) {
            return { success: false, error: String(err?.message || err) };
          }
        }
      });

      modelContext.registerTool({
        name: 'submit_lead_inquiry',
        description: 'Submit a new business growth inquiry or qualified customer lead to Aaditech BGA via /api/public/leads.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Lead contact name' },
            phone: { type: 'string', description: 'Contact phone number' },
            email: { type: 'string', description: 'Lead contact email (optional)' },
            company: { type: 'string', description: 'Business name (optional)' },
            service: { type: 'string', description: 'Requested service (optional)' },
            budget: { type: 'string', description: 'Estimated budget (optional)' },
            source: { type: 'string', description: 'Acquisition channel (optional)' },
            notes: { type: 'string', description: 'Inquiry details (optional)' },
            publicFormToken: { type: 'string', description: 'Optional workspace public form token when submitting outside a verified tenant domain' },
            public_form_token: { type: 'string', description: 'Alias for publicFormToken' }
          },
          required: ['name', 'phone']
        },
        execute: async (args: any) => {
          try {
            if (!args || typeof args !== 'object') {
              return { success: false, status: 400, error: 'Inquiry payload object is required.' };
            }
            const name = typeof args.name === 'string' ? args.name.trim() : '';
            const phone = typeof args.phone === 'string' ? args.phone.trim() : '';
            if (!name || !phone) {
              return { success: false, status: 400, error: 'name and phone are required.' };
            }
            const rawToken = args.publicFormToken || args.public_form_token || args.formToken || args.form_token || args.token;
            const payload: Record<string, any> = { ...args, name, phone };
            if (typeof rawToken === 'string' && rawToken.trim()) {
              payload.publicFormToken = rawToken.trim();
            }
            const res = await fetch('/api/public/leads', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const data = await readJsonSafely(res);
            if (!res.ok) {
              return { success: false, status: res.status, error: data?.error || `HTTP ${res.status}` };
            }
            return data;
          } catch (err: any) {
            return { success: false, error: String(err?.message || err) };
          }
        }
      });
    }
  } catch (e) {
    console.warn('[WebMCP] In-browser agent registration notice:', e);
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
