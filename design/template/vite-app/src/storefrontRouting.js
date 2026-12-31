import { farmStaging } from './farmStagingMode.js';
import { isDeliveryPath } from './farmBuying.js';

const previewExperiences = new Map([
  ['test.deckfamilyfarm.com', 'farm'],
  ['test-store.deckfamilyfarm.com', 'store'],
  ['test-subscribe.deckfamilyfarm.com', 'subscribe'],
  ['test.subscriptions.deckfamilyfarm.com', 'subscribe'],
  ['test-admin.deckfamilyfarm.com', 'admin'],
  ['test-newsletter.deckfamilyfarm.com', 'newsletter'],
  ['test-dropsites.deckfamilyfarm.com', 'dropsites'],
  ['test-turkeys.deckfamilyfarm.com', 'turkeys'],
  ['test-merchandise.deckfamilyfarm.com', 'merchandise']
]);

export function previewExperience(host) {
  const primaryHosts = import.meta.env?.VITE_FARM_PREVIEW_HOST?.split(',').map(value => value.trim()) || [];
  return previewExperiences.get(host) || (host && primaryHosts.includes(host) ? 'farm' : '');
}

export function connectedPreviewUrl(path, location = window.location) {
  return `${previewExperience(location.hostname) === 'farm' ? location.origin : 'https://test.deckfamilyfarm.com'}${path}`;
}

export function isLocalStorefrontHost(host) {
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
}

export function isFarmPreviewHost(host) {
  return farmStaging || previewExperience(host) === 'farm';
}

export function usesFarmHomepage(href) {
  const url = new URL(href);
  if (farmStaging) return /^\/(?:farm\/?)?$/.test(url.pathname);
  // Leave existing hash-based app routes available, including staff and account recovery.
  if (url.hash.startsWith('#/') || /^#(?:admin|account|reset-password|turkeys|merchandise|liability|subscribe|dropsites)(?:[/?]|$)/.test(url.hash) || url.searchParams.has('experience')) return false;
  if (isLocalStorefrontHost(url.hostname)) return /^\/farm\/?$/.test(url.pathname);
  return (url.hostname === 'www.deckfamilyfarm.com' || isFarmPreviewHost(url.hostname)) && url.pathname === '/';
}

export function usesFarmSiteCopy(href) {
  const url = new URL(href);
  if (url.hash.startsWith('#/')) return false;
  if (url.hostname === 'www.deckfamilyfarm.com' || isFarmPreviewHost(url.hostname)) {
    return /^\/(?:the-farm|the-farmily|intern-program|dogs|land-search|events|event-details\/[^/]+)\/?$/.test(url.pathname);
  }
  return isLocalStorefrontHost(url.hostname) &&
    /^\/(?:the-farm|the-farmily|intern-program|dogs|events|land-search|one-more-step|test|turkey|blog)\/?$|^\/(?:event-details|product-page|profile|post|farm-blog-archive)(?:\/|$)/.test(url.pathname);
}

export function usesFarmDelivery(href) {
  const url = new URL(href);
  return !url.hash.startsWith('#/') && isDeliveryPath(url.pathname) &&
    (url.hostname === 'www.deckfamilyfarm.com' || isFarmPreviewHost(url.hostname) || isLocalStorefrontHost(url.hostname));
}

export function usesAdminPortal(href) {
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  // Emailed password-reset links still use the shared account recovery screen.
  if (route === 'reset-password') return false;
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  return url.hostname === 'admin.deckfamilyfarm.com' || previewExperience(url.hostname) === 'admin' || pathRoute === 'admin' || url.searchParams.get('experience') === 'admin';
}

export function usesTurkeyStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  const reserved = ['admin', 'account', 'subscribe', 'dropsites', 'merchandise', 'reset-password'];
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  if (reserved.includes(route.split('/')[0]) || reserved.includes(pathRoute) || route.startsWith('liability/') || pathRoute === 'liability') return false;
  if (['subscribe','dropsites','store','merchandise'].includes(url.searchParams.get('experience'))) return false;
  return url.hostname === 'turkeys.deckfamilyfarm.com' || previewExperience(url.hostname) === 'turkeys' || pathRoute === 'turkeys' || url.searchParams.get('experience') === 'turkeys' || route === 'turkeys' || route.startsWith('turkeys/');
}

export function usesMerchandiseStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  const route = url.hash.replace(/^#\/?/, '').split('?')[0];
  const pathRoute = url.pathname.replace(/^\//, '').split('/')[0];
  const reserved = ['admin', 'account', 'subscribe', 'dropsites', 'turkeys', 'reset-password'];
  if (reserved.includes(route.split('/')[0]) || reserved.includes(pathRoute) || route.startsWith('liability/') || pathRoute === 'liability') return false;
  if (['subscribe', 'dropsites', 'store', 'turkeys'].includes(url.searchParams.get('experience'))) return false;
  return url.hostname === 'merchandise.deckfamilyfarm.com' || previewExperience(url.hostname) === 'merchandise' || pathRoute === 'merchandise' || url.searchParams.get('experience') === 'merchandise' || route === 'merchandise' || route.startsWith('merchandise/');
}

export function usesNewsletterStorefront(href) {
  if (usesAdminPortal(href)) return false;
  const url = new URL(href);
  if (/^#\/?(?:admin|account|reset-password)(?:[/?]|$)/.test(url.hash)) return false;
  return url.hostname === 'newsletter.deckfamilyfarm.com' || previewExperience(url.hostname) === 'newsletter' || /^\/newsletter(?:\/|$)/.test(url.pathname);
}
