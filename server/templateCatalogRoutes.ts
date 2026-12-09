import type {Express} from 'express';
import {getAllTemplates} from './templates/definitions';
import {getAllPalettes} from './templates/palettes';

export function registerTemplateCatalogRoutes(app:Express){
// AI Template Definitions List
app.get('/api/ai/templates', async (_req, res) => {
  try {
    const templates = getAllTemplates();
    res.json({ success: true, templates });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to list templates' });
  }
});

// Color Palettes Library API
app.get('/api/templates/palettes', async (req, res) => {
  try {
    const brandPrimary = req.query.primaryColor ? String(req.query.primaryColor) : undefined;
    const palettes = getAllPalettes(brandPrimary);
    res.json({ success: true, palettes });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to list palettes' });
  }
});

}
