import { previewExperience } from './storefrontRouting.js';

const api = (import.meta.env?.VITE_API_BASE || '/api').replace(/\/$/, '');
const imagePrefix = '/api/newsletter/images/';

export function newsletterBase(location = window.location) {
  return location.hostname === 'newsletter.deckfamilyfarm.com' || previewExperience(location.hostname) === 'newsletter' ? '' : '/newsletter';
}

export function newsletterHomeUrl(location = window.location) {
  return `${newsletterBase(location)}/`;
}

export function newsletterUrl(kind, slug, location = window.location) {
  const base = newsletterBase(location);
  if (kind === 'blog') return `${base}${slug ? `/post/${encodeURIComponent(slug)}` : '/blog'}`;
  return `${base}/archive${slug ? `/${encodeURIComponent(slug)}` : ''}`;
}

const formatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'America/Los_Angeles' });

export function newsletterDate(value) {
  const date = new Date(value || '');
  return Number.isNaN(date.valueOf()) ? '' : formatter.format(date);
}

async function requestNewsletter(path, signal) {
  const response = await fetch(`${api}/newsletter/${path}`, { signal });
  const data = await response.json().catch(error => {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  });
  if (!response.ok || !data) {
    const error = new Error(data?.error || 'The newsletter could not be loaded.');
    error.status = response.ok ? 502 : response.status;
    throw error;
  }
  return data;
}

export function fetchNewsletter(kind, slug, query, signal) {
  const path = slug ? `/${encodeURIComponent(slug)}` : '';
  return requestNewsletter(`entries/${kind}${path}${query || ''}`, signal);
}

export function fetchLatestNewsletter(signal) {
  return requestNewsletter('latest-issue', signal);
}

export function publicNewsletterImage(src) {
  return src?.startsWith(imagePrefix) ? `${api}/newsletter/images/${src.slice(imagePrefix.length)}` : '';
}

export async function privateNewsletterImage(src, token, signal) {
  if (!src?.startsWith(imagePrefix)) return '';
  const response = await fetch(`${api}/admin/newsletter/images/${src.slice(imagePrefix.length)}`, {
    headers: { Authorization: `Bearer ${token}` }, signal
  });
  if (!response.ok) throw new Error('Image unavailable.');
  return URL.createObjectURL(await response.blob());
}

export async function previewNewsletterFarmImage(name, token, signal) {
  const query = new URLSearchParams({ name });
  const response = await fetch(`${api}/admin/newsletter/farm-media/preview?${query}`, {
    headers: { Authorization: `Bearer ${token}` }, signal
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'The farm image could not be previewed.');
  }
  return URL.createObjectURL(await response.blob());
}

export async function uploadNewsletterImage(file, token) {
  const form = new FormData();
  form.set('file', file);
  const response = await fetch(`${api}/admin/newsletter/images`, {
    method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The image could not be uploaded.');
  return data.url;
}
