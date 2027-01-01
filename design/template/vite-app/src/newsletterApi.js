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

export const blogSearchLimit = 120;

export function normalizeBlogSearch(value) {
  return value.slice(0, blogSearchLimit).trim().replace(/\s+/g, ' ');
}

export async function searchBlogEntries(topic, page, search, signal) {
  const fetchPage = number => fetchNewsletter('blog', null, `?${new URLSearchParams({ topic, page: number })}`, signal);
  const first = await fetchPage(1);
  const { pageSize } = first;
  const terms = normalizeBlogSearch(search).toLowerCase().split(' ');
  const matches = new Map();
  const addMatches = ({ entries }) => {
    for (const entry of entries) {
      const text = [entry.title, entry.summary, ...entry.topics].join(' ').toLowerCase();
      if (terms.every(term => text.includes(term))) matches.set(entry.slug, entry);
    }
  };
  addMatches(first);
  const pages = Math.ceil(first.total / pageSize);
  const batchSize = 4;
  for (let start = 2; start <= pages; start += batchSize) {
    const remaining = Math.min(batchSize, pages - start + 1);
    const batch = await Promise.all(Array.from({ length: remaining }, (_, index) => fetchPage(start + index)));
    batch.forEach(addMatches);
  }
  return {
    entries: Array.from(matches.values()).slice((page - 1) * pageSize, page * pageSize),
    topics: first.topics,
    total: matches.size,
    pageSize
  };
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
