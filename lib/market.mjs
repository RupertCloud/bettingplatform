// Which market this site serves, chosen at build time with NEXT_PUBLIC_MARKET (CM by default).
// Switching market changes the currency new players register in; it never converts an existing balance.

export const MARKETS = {
  CM: { country: 'CM', jurisdiction: 'CM', currency: 'XAF', name: 'Cameroon', timeZone: 'Africa/Douala' },
  UG: { country: 'UG', jurisdiction: 'UG', currency: 'UGX', name: 'Uganda', timeZone: 'Africa/Kampala' },
};

export const MARKET = MARKETS[process.env.NEXT_PUBLIC_MARKET ?? 'CM'] ?? MARKETS.CM;
