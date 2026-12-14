export function usesAdminPortal(href) {
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  // Emailed password-reset links still use the shared account recovery screen.
  if (route === 'reset-password') return false;
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  return url.hostname === 'admin.deckfamilyfarm.com' || pathRoute === 'admin' || url.searchParams.get('experience') === 'admin';
}

export function usesTurkeyStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  const reserved = ['admin', 'account', 'subscribe', 'dropsites', 'merchandise', 'reset-password'];
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  if (reserved.includes(route.split('/')[0]) || reserved.includes(pathRoute) || route.startsWith('liability/') || pathRoute === 'liability') return false;
  if (['subscribe','dropsites','store','merchandise'].includes(url.searchParams.get('experience'))) return false;
  return url.hostname === 'turkeys.deckfamilyfarm.com' || pathRoute === 'turkeys' || url.searchParams.get('experience') === 'turkeys' || route === 'turkeys' || route.startsWith('turkeys/');
}

export function usesMerchandiseStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  const reserved = ['admin', 'account', 'subscribe', 'dropsites', 'turkeys', 'reset-password'];
  if (reserved.includes(route.split('/')[0]) || reserved.includes(pathRoute) || route.startsWith('liability/') || pathRoute === 'liability') return false;
  if (['subscribe', 'dropsites', 'store', 'turkeys'].includes(url.searchParams.get('experience'))) return false;
  return url.hostname === 'merchandise.deckfamilyfarm.com' || pathRoute === 'merchandise' || url.searchParams.get('experience') === 'merchandise' || route === 'merchandise' || route.startsWith('merchandise/');
}

export function usesNewsletterStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  if (/^#\/?(?:admin|account|reset-password)(?:[/?]|$)/.test(url.hash)) return false;
  return url.hostname === 'newsletter.deckfamilyfarm.com' || /^\/newsletter(?:\/|$)/.test(url.pathname);
}
