import React, { useState, useEffect, useRef } from 'react';
import {
  CreditCard,
  CheckCircle2,
  FileText,
  Download,
  Zap,
  TrendingUp,
  Cpu,
  Users,
  Shield,
  Clock,
  Sparkles,
  IndianRupee,
  Layers,
  X,
  Printer,
  UserPlus,
  Loader2,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { BusinessProfile } from '../types';
import {
  fetchCompanyInvoicesApi,
  fetchCompanySubscriptionApi,
  fetchInvoiceDetailsApi,
  getStoredUser,
  CompanyInvoiceRecord,
  CompanySubscriptionRecord,
} from '../services/authService';

interface BillingAdminViewProps {
  business: BusinessProfile;
}

export const BillingAdminView: React.FC<BillingAdminViewProps> = ({ business }) => {
  const [activeTab, setActiveTab] = useState<'plans' | 'ai_cost' | 'invoices' | 'team'>('plans');

  // Modal & Live State
  const [invoices, setInvoices] = useState<CompanyInvoiceRecord[]>([]);
  const [subscription, setSubscription] = useState<CompanySubscriptionRecord | null>(null);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any | null>(null);
  const [selectedInvoiceDetails, setSelectedInvoiceDetails] = useState<any | null>(null);
  const [isLoadingInvoiceModal, setIsLoadingInvoiceModal] = useState(false);
  const invoiceRequestGeneration = useRef(0);
  const currentUser = getStoredUser();
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Load live invoices and subscription
  const loadBillingData = async () => {
    const targetCompanyId = business.id || '';
    if (!targetCompanyId) {
      setInvoices([]);
      setSubscription(null);
      return;
    }
    setIsLoadingInvoices(true);
    try {
      const [invs, sub] = await Promise.all([
        fetchCompanyInvoicesApi(targetCompanyId),
        fetchCompanySubscriptionApi(targetCompanyId),
      ]);
      setInvoices(invs || []);
      setSubscription(sub || null);
    } catch (err) {
      console.warn('Failed loading billing data:', err);
      setInvoices([]);
      setSubscription(null);
    } finally {
      setIsLoadingInvoices(false);
    }
  };

  useEffect(() => {
    loadBillingData();
  }, [business.id]);

  const handleOpenInvoiceModal = async (inv: CompanyInvoiceRecord) => {
    const generation = ++invoiceRequestGeneration.current;
    setSelectedInvoice(inv);
    setSelectedInvoiceDetails(null);
    setIsLoadingInvoiceModal(true);
    try {
      const details = await fetchInvoiceDetailsApi(inv.id);
      if (generation !== invoiceRequestGeneration.current) return;
      if (details?.invoiceNumber === inv.id) {
        setSelectedInvoiceDetails(details);
      } else {
        setSelectedInvoiceDetails(null);
      }
    } catch {
      if (generation === invoiceRequestGeneration.current) setSelectedInvoiceDetails(null);
    } finally {
      if (generation === invoiceRequestGeneration.current) setIsLoadingInvoiceModal(false);
    }
  };

  // Platform subscription purchases require a separate verified platform checkout.
  const activePlanId = subscription?.status === 'active' ? subscription.plan_id : null;

  // Subscription Tiers (Section 69)
  const plans = [
    {
      id: 'starter',
      name: 'Starter Tier',
      price: '₹499',
      period: '/month',
      description: 'Ideal for single-location micro businesses starting out with Google & Reviews.',
      features: [
        'Google Business Profile Manager',
        'Review Auto-Replies with Safety Guardrails',
        '30 AI Content Posts / month',
        'Telegram Bot Daily Briefings',
        'Email Support',
      ],
      isCurrent: activePlanId === 'starter',
    },
    {
      id: 'growth',
      name: 'Growth Tier',
      price: '₹799',
      period: '/month',
      badge: activePlanId === 'growth' ? 'Current Active Plan' : undefined,
      description: 'Full autonomous marketing engine for growing local companies like Aaditech Solution.',
      features: [
        'Everything in Starter',
        'Autonomous AI Marketing Autopilot (24/7)',
        'Local SEO 3x3 Geo-Rank Grid & Tracking',
        'Competitor Radar (Tracks 3 Rivals)',
        'WhatsApp CRM & Lead Scoring Engine',
        'Reel Script & Video Storyboard Engine',
        'Mini Website Builder with Custom Subpages',
      ],
      isCurrent: activePlanId === 'growth',
    },
    {
      id: 'pro',
      name: 'Pro Automation Tier',
      price: '₹1,499',
      period: '/month',
      description: 'Maximum AI power, unmetered generations & multi-channel sync.',
      features: [
        'Everything in Growth',
        'Zero-Touch Autonomous Execution',
        'Unlimited AI Content & Storyboards',
        'WhatsApp Cloud Webhook Auto-Responder',
        'Priority GPU Inference Queue',
        'Dedicated Technical Growth Manager',
      ],
      isCurrent: activePlanId === 'pro',
    },
    {
      id: 'agency',
      name: 'Agency Multi-Client',
      price: '₹4,999',
      period: '/month',
      description: 'For digital agencies managing 10+ client businesses with white label.',
      features: [
        'Up to 15 Business Locations',
        'White-Label CNAME Client Portal',
        'Custom Brand Kits per Client',
        'Consolidated Billing & GST Handling',
        'Client-Facing Sub-Accounts & RBAC',
      ],
      isCurrent: activePlanId === 'agency',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 shadow-sm border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-xs font-bold rounded-full flex items-center gap-1">
              <CreditCard className="w-3 h-3" /> Workspace Billing & Access
            </span>
            <span className="text-xs text-emerald-400 font-bold">
              {subscription ? `Subscription: ${subscription.status}` : 'No confirmed subscription'}
            </span>
          </div>
          <h1 className="text-2xl font-black tracking-tight">Admin, Subscriptions & Ledger</h1>
          <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl">
            Subscription records, verified payment receipts, and workspace account status for {business.name || 'your workspace'}.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center bg-slate-800 p-1 rounded-2xl border border-slate-700">
          <button
            onClick={() => setActiveTab('plans')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'plans' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            Plans
          </button>
          <button
            onClick={() => setActiveTab('ai_cost')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'ai_cost' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            AI Cost Audit
          </button>
          <button
            onClick={() => setActiveTab('invoices')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'invoices' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            GST Invoices
          </button>
          <button
            onClick={() => setActiveTab('team')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'team' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            Team & RBAC
          </button>
        </div>
      </div>

      {/* Tab 1: Subscription Tiers */}
      {activeTab === 'plans' && (
        <div className="space-y-4">
          {checkoutError && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 text-xs text-rose-900 flex items-center justify-between gap-3 animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{checkoutError}</span>
              </div>
              <button
                onClick={() => setCheckoutError(null)}
                className="text-rose-500 hover:text-rose-800 text-xs font-bold"
              >
                Dismiss
              </button>
            </div>
          )}
          {checkoutNotice && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-xs text-emerald-900 flex items-center justify-between gap-3 animate-in fade-in">
              <div className="flex items-center gap-2 flex-wrap">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{checkoutNotice}</span>
                {checkoutNotice.includes('https://') && (
                  <a
                    href={checkoutNotice.split(': ')[1] || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:text-indigo-800 underline ml-1"
                  >
                    Open Checkout Gateway <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <button
                onClick={() => setCheckoutNotice(null)}
                className="text-slate-400 hover:text-slate-600 text-xs font-bold shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.map((p) => (
              <div
                key={p.id}
                className={`rounded-3xl p-5 border flex flex-col justify-between transition ${
                  p.isCurrent
                    ? 'bg-white border-indigo-600 shadow-md ring-2 ring-indigo-500/20'
                    : 'bg-white border-slate-200 shadow-xs'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-bold text-slate-900 text-base">{p.name}</h3>
                    {p.isCurrent && (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-extrabold text-[10px] rounded-full">
                        Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-1 my-2">
                    <span className="text-3xl font-black text-slate-900">{p.price}</span>
                    <span className="text-xs text-slate-500 font-semibold">{p.period}</span>
                  </div>
                  <p className="text-xs text-slate-600 mb-4">{p.description}</p>
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    {p.features.map((f, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs text-slate-700">
                        <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 flex-shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-6 pt-3">
                  <button
                    disabled
                    className="w-full py-2.5 rounded-xl font-bold text-xs bg-slate-100 text-slate-500 cursor-not-allowed"
                  >
                    {p.isCurrent ? 'Current confirmed plan' : 'Verified checkout unavailable'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: AI Usage & Metering */}
      {activeTab === 'ai_cost' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Cpu className="w-5 h-5 text-indigo-600" /> AI Token & Inference Metering
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Per-workspace AI token counting and provider billing telemetry are not yet connected. No estimated or sample usage figures are displayed here.
              </p>
            </div>
            <span className="px-3 py-1 bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold rounded-xl shrink-0">
              Unavailable
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-xs font-bold text-slate-500">Monthly Inference Cost</span>
              <div className="text-xl font-black text-slate-400 mt-1">Not metered</div>
            </div>
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-xs font-bold text-slate-500">Total Tokens Processed</span>
              <div className="text-xl font-black text-slate-400 mt-1">Not metered</div>
            </div>
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-xs font-bold text-slate-500">Recorded Plan Fee</span>
              <div className="text-xl font-black text-slate-900 mt-1">
                {subscription ? `₹${Number(subscription.amount).toFixed(0)}/mo` : 'None recorded'}
              </div>
            </div>
          </div>

          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Check your cloud AI provider billing console for authoritative token usage and charges until server-side per-tenant metering is enabled.
            </span>
          </div>
        </div>
      )}

      {/* Tab 3: GST Invoices (Section 71) */}
      {activeTab === 'invoices' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <FileText className="w-5 h-5 text-indigo-600" /> Payment Receipts & Ledger Records
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Recorded amounts and payment references. Tax invoice compliance is not certified here.
              </p>
            </div>
            <button
              onClick={loadBillingData}
              disabled={isLoadingInvoices}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingInvoices ? 'animate-spin' : ''}`} />
              <span>Refresh Ledger</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-y border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="py-3 px-4">Invoice #</th>
                  <th className="py-3 px-4">Billing Date</th>
                  <th className="py-3 px-4">Plan / Service</th>
                  <th className="py-3 px-4">Recorded Amount</th>
                  <th className="py-3 px-4">Recorded Tax</th>
                  <th className="py-3 px-4">Recorded Total</th>
                  <th className="py-3 px-4">Status / Method</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/50">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">{inv.id}</td>
                    <td className="py-3 px-4 text-slate-600">{inv.date}</td>
                    <td className="py-3 px-4 font-medium text-slate-700">{inv.plan}</td>
                    <td className="py-3 px-4 text-slate-600">₹{Number(inv.amount).toFixed(2)}</td>
                    <td className="py-3 px-4 text-slate-500">₹{Number(inv.gst_amount).toFixed(2)}</td>
                    <td className="py-3 px-4 font-black text-slate-900">₹{Number(inv.total_amount).toFixed(2)}</td>
                    <td className="py-3 px-4">
                      <div className="flex flex-col">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                          Recorded: {inv.status}
                        </span>
                        <span className="text-[10px] text-slate-400">{inv.payment_method}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => handleOpenInvoiceModal(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[11px] font-bold transition"
                      >
                        <Download className="w-3 h-3" /> View / PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: Team & Access */}
      {activeTab === 'team' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" /> Workspace Owner & Team Access
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Each workspace is currently scoped to its authenticated owner account. Multi-user invites and role assignments are not yet enabled.
              </p>
            </div>
            <button
              type="button"
              disabled
              className="px-3 py-1.5 bg-slate-100 text-slate-500 rounded-xl text-xs font-bold cursor-not-allowed shrink-0"
            >
              Invites unavailable
            </button>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-xs text-slate-900">
                  {currentUser?.full_name || 'Signed-in Account'}
                </span>
                <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded-md">
                  {currentUser?.is_platform_admin ? 'Platform Admin' : (currentUser?.role || 'Owner')}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{currentUser?.email || 'Not available'}</div>
              <div className="text-[11px] text-slate-600 mt-1 flex items-center gap-1 font-medium">
                <Shield className="w-3 h-3 text-indigo-600" /> Authenticated session owner for this workspace
              </div>
            </div>
            <span className="px-2 py-1 bg-emerald-100 text-emerald-800 text-xs font-bold rounded-lg">
              Active Session
            </span>
          </div>
        </div>
      )}

      {/* Official Tax Invoice Modal */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-indigo-400" />
                <span className="font-bold text-sm">Ledger record • {selectedInvoice.id}</span>
              </div>
              <button
                onClick={() => {
                  invoiceRequestGeneration.current++;
                  setSelectedInvoice(null);
                  setSelectedInvoiceDetails(null);
                }}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-700 max-h-[75vh] overflow-y-auto">
              {isLoadingInvoiceModal ? <p role="status">Loading confirmed ledger record…</p> : !selectedInvoiceDetails ? (
                <p role="alert">Record details could not be confirmed. Close and retry.</p>
              ) : (
                <>
                  <h3 className="font-bold text-base">{selectedInvoiceDetails.documentType === 'VERIFIED_PAYMENT_RECEIPT' ? 'Verified payment receipt' : 'Unverified ledger record'}</h3>
                  <p>{selectedInvoiceDetails.invoiceDate} • {selectedInvoiceDetails.status}</p>
                  <p>{selectedInvoiceDetails.serviceDescription}</p>
                  <p>Customer: {selectedInvoiceDetails.buyer?.customerName || 'Not recorded'}</p>
                  {selectedInvoiceDetails.paymentId && <p>Payment reference: {selectedInvoiceDetails.paymentId}</p>}
                  <dl className="space-y-2 border rounded-xl p-3">
                    <div className="flex justify-between"><dt>Recorded amount</dt><dd>₹{Number(selectedInvoiceDetails.summary?.recordedAmount).toFixed(2)}</dd></div>
                    <div className="flex justify-between"><dt>Recorded tax (not certified)</dt><dd>₹{Number(selectedInvoiceDetails.summary?.recordedTax).toFixed(2)}</dd></div>
                    <div className="flex justify-between font-bold"><dt>Recorded total</dt><dd>₹{Number(selectedInvoiceDetails.summary?.grandTotal).toFixed(2)}</dd></div>
                  </dl>
                  <p className="text-slate-500">This record is not a certified GST tax invoice. Seller tax details and allocation require separate verification.</p>
                </>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  invoiceRequestGeneration.current++;
                  setSelectedInvoice(null);
                  setSelectedInvoiceDetails(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 transition"
              >
                Close
              </button>
              <button
                disabled={isLoadingInvoiceModal || !selectedInvoiceDetails}
                onClick={() => window.print()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" /> Print / Save Record
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
