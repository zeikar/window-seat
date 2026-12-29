import type { Page } from '@playwright/test';
import { OPENING_DWELL_S, STATION_DEPART_ACCEL } from '../src/config';

// The ride starts standing at the last station before distance 0 (PLAN §4) and departs after a short dwell.
// A test that needs the train already running at its speed rides through the stop first.

/**
 * If the ride stands at a station, run the real simulation (debug `simulate`, at the frame
 * clock's dt cap) through the rest of the dwell and the departure, until the train runs at its
 * target speed; a frozen ride or one already moving is left alone. Draws one frame.
 */
export async function departStation(page: Page): Promise<void> {
  await page.evaluate(
    ({ dwell, accel }) => {
      const h = window.__windowSeat!;
      if (h.rideState !== 'STOPPED') return;
      h.simulate(dwell + h.targetSpeed / accel + 0.5, 0.1);
    },
    { dwell: OPENING_DWELL_S, accel: STATION_DEPART_ACCEL },
  );
}
