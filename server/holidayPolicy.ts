// Missing legacy settings mean no holiday pause. Invalid stored values fail closed.
export function holidayPauseState(payload: any): boolean | null {
  if (payload == null) return false;
  if (typeof payload !== 'object' || Array.isArray(payload)) return null;
  const settings = payload.engine_settings;
  if (settings === undefined || settings === null) return false;
  if (typeof settings !== 'object' || Array.isArray(settings)) return null;
  return settings.isHolidayPaused === undefined ? false :
    typeof settings.isHolidayPaused === 'boolean' ? settings.isHolidayPaused : null;
}

// Ordinary settings autosave is never authorized to change the dedicated pause switch.
export function mergeOrdinaryEngineSettings(existing: any, incoming: any) {
  const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
  const patch = incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {};
  const { isHolidayPaused: ignored, ...allowed } = patch;
  return { ...base, ...allowed };
}
export async function holidayAllowsDispatch(companyId: string, read: (id: string) => Promise<any>): Promise<boolean> {
  if (!companyId) return false;
  try { return holidayPauseState(await read(companyId)) === false; } catch { return false; }
}
