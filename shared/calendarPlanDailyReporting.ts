export const CALENDAR_PLAN_DAILY_ACTIVITY={
 calendarPlanCreated:'Plans created',
 calendarPlanClosed:'Plans closed',
 calendarRequestSealed:'Plan requests sealed',
 calendarGenerationAdmitted:'Plan item generation admissions',
 calendarItemSaved:'Plan item drafts saved',
 calendarItemFailed:'Plan item generation failures',
 calendarItemCancelled:'Plan items cancelled',
 calendarPhotoAttached:'Plan item photos attached',
 calendarPhotoDetached:'Plan item photos detached',
 calendarSlotPending:'Selected-day slots pending',
 calendarSlotGenerating:'Selected-day slots generating',
 calendarSlotFailed:'Selected-day slots with failed generation',
 calendarSlotCancelled:'Selected-day slots cancelled',
 calendarSlotSaved:'Selected-day slots with a saved draft',
 calendarSlotMissingPost:'Saved selected-day slots missing their linked post',
 calendarSlotAdmittedPost:'Saved selected-day slots with retained publishing admission',
 calendarSlotPublishedPost:'Saved selected-day slots with a recorded published claim',
} as const;

export function reconcileSavedCalendarSlots(activity: {
 calendarSlotSaved: number;
 calendarSlotMissingPost: number;
 calendarSlotPublishedPost: number;
}) {
 const {calendarSlotSaved:saved,calendarSlotMissingPost:missing,calendarSlotPublishedPost:published} = activity;
 if (![saved,missing,published].every(value => Number.isSafeInteger(value) && value >= 0) ||
     published > saved || missing > saved - published) {
  throw new Error('CALENDAR_SLOT_OUTCOMES_INVALID');
 }
 return {published,missing,awaitingEvidence:saved-published-missing};
}
