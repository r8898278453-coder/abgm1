import assert from 'node:assert/strict';
import { holidayPauseState, mergeOrdinaryEngineSettings, holidayAllowsDispatch } from '../server/holidayPolicy';

async function testHolidayPolicy() {
  assert.equal(holidayPauseState(null), false);
  assert.equal(holidayPauseState({}), false);
  assert.equal(holidayPauseState({ engine_settings: { isHolidayPaused: true } }), true);
  assert.equal(holidayPauseState({ engine_settings: { isHolidayPaused: false } }), false);
  assert.equal(holidayPauseState({ engine_settings: { isHolidayPaused: 'false' } }), null);
  assert.equal(holidayPauseState({ engine_settings: [] }), null);
  assert.deepEqual(mergeOrdinaryEngineSettings({isHolidayPaused:true, approvalSettings:{old:true}}, {isHolidayPaused:false, approvalSettings:{new:true}}), {isHolidayPaused:true, approvalSettings:{new:true}});
  assert.deepEqual(mergeOrdinaryEngineSettings({}, {isHolidayPaused:true}), {});
  assert.equal(await holidayAllowsDispatch('a', async () => null), true);
  assert.equal(await holidayAllowsDispatch('a', async () => ({engine_settings:{isHolidayPaused:true}})), false);
  assert.equal(await holidayAllowsDispatch('a', async () => ({engine_settings:{isHolidayPaused:1}})), false);
  assert.equal(await holidayAllowsDispatch('a', async () => {throw Error('DB unavailable')}), false);
  assert.equal(await holidayAllowsDispatch('', async () => {throw Error('unexpected read')}), false);
  assert.equal(await holidayAllowsDispatch('a', async id => ({engine_settings:{isHolidayPaused:id==='b'}})), true);
  assert.equal(await holidayAllowsDispatch('b', async id => ({engine_settings:{isHolidayPaused:id==='b'}})), false);
}

await testHolidayPolicy();
