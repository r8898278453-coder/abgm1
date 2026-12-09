import type {Express,Request,Response} from 'express';
import type {DbUser,DbCompany} from './db';
import type {AgencyOperation} from '../shared/agency';
import path from 'path';
import fs from 'fs';
export function registerBrandAssetRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;company?:DbCompany;error?:string;status:number}>;createCompanyAsset:typeof import('./db').createCompanyAsset;getCompanyAssets:typeof import('./db').getCompanyAssets;getCompanyAssetById:typeof import('./db').getCompanyAssetById;deleteCompanyAsset:typeof import('./db').deleteCompanyAsset;runAssetUpload:(req:Request,res:Response)=>Promise<void>}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,runAssetUpload,createCompanyAsset,getCompanyAssets,getCompanyAssetById,deleteCompanyAsset}=deps;
// Upload new brand asset (logo or business photo)
app.post('/api/companies/:id/assets', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    const access = await verifyCompanyWorkspaceAccess(user, id, 'manage');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }

    try {
      await runAssetUpload(req, res);
    } catch {
      // response already dispatched inside runAssetUpload on multer validation error
      return;
    }

    if (!req.file) {
      res.status(400).json({ success: false, error: 'No image file uploaded' });
      return;
    }

    const rawType = (req.body?.asset_type || 'photo').toString().toLowerCase().trim();
    const assetType: 'logo' | 'photo' = rawType === 'logo' ? 'logo' : 'photo';
    const label = req.body?.label ? String(req.body.label).trim() : (req.file.originalname || null);

    const safeCompanyId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    const assetUrl = `/uploads/${safeCompanyId}/${req.file.filename}`;

    const asset = await createCompanyAsset(id, assetType, assetUrl, label);

    res.status(201).json({
      success: true,
      asset,
      message: `${assetType === 'logo' ? 'Brand logo' : 'Business photo'} uploaded successfully`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// List all brand assets for a company
app.get('/api/companies/:id/assets', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    const access = await verifyCompanyWorkspaceAccess(user, id, 'read');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }

    const assets = await getCompanyAssets(id);
    res.json({ success: true, assets });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// Delete a brand asset
app.delete('/api/companies/:id/assets/:assetId', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id, assetId } = req.params;
    const access = await verifyCompanyWorkspaceAccess(user, id, 'manage');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }

    const asset = await getCompanyAssetById(assetId);
    if (!asset || asset.company_id !== id) {
      res.status(404).json({ success: false, error: 'Asset not found for this company' });
      return;
    }

    // Delete local file from disk if present
    if (asset.url && asset.url.startsWith('/uploads/')) {
      const relPath = asset.url.replace(/^\//, '');
      const filePath = path.join(process.cwd(), relPath);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch (fErr: any) {
          console.warn('[Asset Delete] File unlink error:', fErr?.message);
        }
      }
    }

    await deleteCompanyAsset(assetId);
    res.json({ success: true, message: 'Asset deleted successfully' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

}
