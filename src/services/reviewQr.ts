import QRCode from 'qrcode-terminal/vendor/QRCode/index.js';

// Use only the current workspace's configured Place ID; never infer one from a business name.
export function reviewLinkFromIntegrations(response: any, companyId: string): string | null {
  if (!companyId || response?.success !== true || response.companyId !== companyId || !Array.isArray(response.integrations)) return null;
  const matches = response.integrations.filter((row: any) => row?.id === 'google_business');
  if (matches.length !== 1) return null;
  const placeId = matches[0].maskedCredentials?.placeId;
  if (typeof placeId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(placeId.trim())) return null;
  return 'https://search.google.com/local/writereview?placeid=' + encodeURIComponent(placeId.trim());
}

// Browser-safe QR matrix encoder (byte mode, error correction M). Canonical URL is ASCII.
export function createReviewQrSvg(link: string): string {
  if (!/^https:\/\/search\.google\.com\/local\/writereview\?placeid=[A-Za-z0-9_-]{1,200}$/.test(link)) throw new Error('INVALID_REVIEW_LINK');
  const qr = new QRCode(-1, 0);
  qr.addData(link);
  qr.make();
  const size = qr.getModuleCount();
  const path: string[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (qr.isDark(y, x)) path.push(`M${x + 4} ${y + 4}h1v1h-1z`);
  }
  const full = size + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${full * 8}" height="${full * 8}" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="white"/><path fill="black" d="${path.join('')}"/></svg>`;
}
