'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { journey } from '../lib/journey.mjs';
import { MARKET } from '../lib/market.mjs';
import { useSlip } from './SlipProvider';

/** Loads what the journey needs. result: null while loading, or { ok, me, journey } / a failed api() result. */
export function useJourney() {
  const { signedIn } = useSlip();
  const [result, setResult] = useState(null);

  const load = useCallback(async () => {
    const [me, bal, bets, config] = await Promise.all([
      api('/v1/me'),
      api(`/v1/wallet/balances?currency=${MARKET.currency}`),
      api('/v1/bets'),
      api('/v1/config'),
    ]);
    if (!me.ok) return setResult(me);
    const cash = bal.ok ? bal.data?.balances?.CASH ?? '0' : '0';
    const betCount = bets.ok ? (bets.data?.bets ?? []).length : 0;
    const demo = config.ok && config.data?.demo === true;
    const mobileMoney = config.ok && config.data?.mobileMoney?.currency === me.data.currency;
    setResult({ ok: true, me: me.data, cash, demo, journey: journey({ me: me.data, cash, betCount, demo, mobileMoney, siteCurrency: MARKET.currency }) });
  }, []);

  useEffect(() => {
    load();
  }, [load, signedIn]);

  return { result, reload: load };
}
