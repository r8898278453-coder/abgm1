import type {Express,Request,Response} from 'express';
import type {DbUser,DbCompany} from './db';
import type {AgencyOperation} from '../shared/agency';
import path from 'path';
import fs from 'node:fs/promises';
/** Only a direct raster file in the exact registered company directory may be unlinked. */
export async function ownedBrandAssetPath(root:string,company:string,url:string):Promise<string|null>{
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(company))throw new Error('ASSET_SCOPE_INVALID');
 const prefix='/uploads/'+company+'/';if(!url.startsWith(prefix))throw new Error('ASSET_SCOPE_INVALID');
 const name=url.slice(prefix.length);if(!/^[A-Za-z0-9_-]+[.](jpg|jpeg|png|webp)$/i.test(name))throw new Error('ASSET_SCOPE_INVALID');
 try{const base=await fs.realpath(root),dir=path.join(base,company),file=path.join(dir,name);if(await fs.realpath(dir)!==dir)throw new Error('ASSET_SCOPE_INVALID');const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||await fs.realpath(file)!==file)throw new Error('ASSET_SCOPE_INVALID');return file;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
}
export function registerBrandAssetRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;company?:DbCompany;error?:string;status:number}>;createCompanyAsset:typeof import('./db').createCompanyAsset;getCompanyAssets:typeof import('./db').getCompanyAssets;getCompanyAssetById:typeof import('./db').getCompanyAssetById;deleteCompanyAsset:typeof import('./db').deleteCompanyAsset;runAssetUpload:(req:Request,res:Response)=>Promise<void>}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,runAssetUpload,createCompanyAsset,getCompanyAssets,getCompanyAssetById,deleteCompanyAsset}=deps;
// Upload new brand asset (logo or business photo)
app.post('/api/companies/:id/assets', async (req, res) => {
  res.set('Cache-Control','no-store');
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    if(!/^[A-Za-z0-9_-]{1,64}$/.test(id)){res.status(400).json({success:false,error:'Invalid workspace'});return;}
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
    res.status(503).json({ success: false, error: 'Asset operation unavailable' });
  }
});

// List all brand assets for a company
app.get('/api/companies/:id/assets', async (req, res) => {
  res.set('Cache-Control','no-store');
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
    res.status(503).json({ success: false, error: 'Asset operation unavailable' });
  }
});

// Delete a brand asset
app.delete('/api/companies/:id/assets/:assetId', async (req, res) => {
  res.set('Cache-Control','no-store');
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

    // Validate local ownership before any write; never unlink a foreign or traversal path.
    let filePath:string|null=null;
    if(asset.url?.startsWith('/uploads/')){try{filePath=await ownedBrandAssetPath(path.join(process.cwd(),'uploads'),id,asset.url);}catch{res.status(409).json({success:false,error:'Asset file ownership could not be confirmed'});return;}}
    if(!await deleteCompanyAsset(assetId,id)){res.status(409).json({success:false,error:'Asset deletion not confirmed'});return;}
    let fileCleanup:'REMOVED'|'NOT_REQUIRED'|'UNCONFIRMED'='NOT_REQUIRED';
    if(filePath){try{await fs.unlink(filePath);fileCleanup='REMOVED';}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')fileCleanup='UNCONFIRMED';}}
    res.json({ success: true, message: fileCleanup==='UNCONFIRMED'?'Asset record deleted; file cleanup unconfirmed':'Asset deleted successfully',fileCleanup });
  } catch (err: any) {
    res.status(503).json({ success: false, error: 'Asset operation unavailable' });
  }
});

}
