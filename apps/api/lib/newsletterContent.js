import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import sanitizeHtml from 'sanitize-html';
import sharp from 'sharp';
import { z } from 'zod';

export const newsletterImagePath = '/api/newsletter/images/';
export const imageIdPattern = /^[a-f0-9]{64}$/;
export const maxNewsletterImageBytes = 12 * 1024 * 1024;
const bodyTags = [
  'p', 'br', 'hr', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u',
  's', 'del', 'sub', 'sup', 'blockquote', 'ul', 'ol', 'li', 'pre', 'code', 'a', 'figure', 'figcaption',
  'img', 'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'
];
const templateToken = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\[(?:UNSUBSCRIBE|MIRROR|UPDATE_PROFILE|DEFAULT_FOOTER|DEFAULT_HEADER|EMAIL|FNAME|LNAME)\]/gi;
const personalized = /\{[{%]|\[(?:UNSUBSCRIBE|MIRROR|UPDATE_PROFILE|DEFAULT_FOOTER|DEFAULT_HEADER|EMAIL|FNAME|LNAME)\]/i;

export class NewsletterError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function newsletterSlug(title) {
  return title.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 150).replace(/-+$/, '');
}

export function newsletterImageId(src) {
  const value = (src || '').startsWith(newsletterImagePath) ? src.slice(newsletterImagePath.length) : '';
  return imageIdPattern.test(value) ? value : null;
}

function safeLink(href) {
  if (!href || /[\u0000-\u0020\\]/.test(href) || personalized.test(href)) return '';
  if (/^\/post\/(?:[a-z0-9-]|%[0-9A-F]{2})+$/i.test(href)) return href;
  if (href.startsWith('#')) return href;
  try {
    const url = new URL(href);
    if (!['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) || url.username || url.password) return '';
    return href;
  } catch {
    return '';
  }
}

export function cleanNewsletterEmail(html) {
  const $ = load(html);
  $('head, script, style, iframe, form, object, embed, input, button, link, meta, [hidden]').remove();
  for (const element of $('a').toArray()) {
    const link = $(element);
    const href = link.attr('href') || '';
    const label = link.text().trim();
    if (personalized.test(href) || /unsubscribe|view (?:this )?(?:email )?in (?:a |your )?browser|manage (?:your )?(?:preferences|subscription)|update (?:your )?profile/i.test(label) ||
        /(?:\.r\.(?:d\.sendibm[0-9]*\.com|brevo\.com)|\/unsubscribe(?:[/?#]|$))/i.test(href)) {
      link.remove();
    }
  }
  for (const element of $('img').toArray()) {
    const img = $(element);
    const style = img.attr('style') || '';
    if (Number(img.attr('width')) === 1 || Number(img.attr('height')) === 1 ||
        /(?:width|height)\s*:\s*1px|display\s*:\s*none/i.test(style) ||
        /(?:\/track(?:ing)?[/?]|\/pixel[/?]|\.r\.d\.sendibm)/i.test(img.attr('src') || '')) img.remove();
  }
  return ($('body').html() || '').replace(templateToken, '');
}

export function removeEmptyNewsletterLists($) {
  const visibleText = /[^\s\u200B\uFEFF]/u;
  let removed = 0;
  for (const list of $('ul, ol').toArray().reverse()) {
    for (const item of $(list).children('li').toArray()) {
      if (visibleText.test($(item).text()) || $(item).find('img[src], hr').length) continue;
      $(item).remove();
      removed++;
    }
    if (!$(list).children().length && !visibleText.test($(list).text())) {
      $(list).remove();
      removed++;
    }
  }
  return removed;
}

export function sanitizeNewsletterBody(html) {
  const sanitized = sanitizeHtml(html, {
    allowedTags: bodyTags,
    allowedAttributes: {
      a: ['href', 'rel'], img: ['src', 'alt', 'loading', 'decoding'], ol: ['start'],
      '*': ['style'], th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan']
    },
    allowedClasses: { div: ['newsletter-gallery'] },
    allowedStyles: {
      '*': {
        'text-align': [/^(left|right|center|justify)$/],
        color: [/^#[0-9a-f]{3,8}$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
        'background-color': [/^#[0-9a-f]{3,8}$/i],
        'font-weight': [/^(bold|normal|[1-9]00)$/],
        'font-style': [/^(italic|normal)$/],
        'text-decoration': [/^(underline|line-through)$/]
      }
    },
    allowProtocolRelative: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'svg', 'math'],
    transformTags: {
      a: (_tag, attrs) => {
        const href = safeLink(attrs.href);
        return href ? { tagName: 'a', attribs: { href, rel: 'noopener noreferrer' } } : { tagName: 'span', attribs: {} };
      },
      img: (_tag, attrs) => ({
        tagName: 'img',
        attribs: {
          src: newsletterImageId(attrs.src) ? attrs.src : '',
          alt: (attrs.alt || '').slice(0, 500), loading: 'lazy', decoding: 'async'
        }
      })
    },
    exclusiveFilter: frame => frame.tag === 'img' && !frame.attribs.src
  }).trim();
  if (!/<(?:ul|ol)\b/i.test(sanitized)) return sanitized;
  const $ = load(sanitized, {}, false);
  return removeEmptyNewsletterLists($) ? $.html().trim() : sanitized;
}

export function newsletterBodyText(html) {
  return load(html, {}, false).root().text().replace(/\s+/g, ' ').trim();
}

const input = z.object({
  title: z.string().trim().min(1).max(220),
  summary: z.string().trim().max(600).default(''),
  author: z.string().trim().max(150).default(''),
  html: z.string().max(750_000).default(''),
  topics: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
  coverImage: z.string().max(110).nullable().default(null),
  coverAlt: z.string().trim().max(300).default(''),
  sourceDate: z.string().datetime({ offset: true }).nullable().default(null),
  sample: z.boolean().default(false)
});

export function normalizeNewsletterContent(value) {
  const parsed = input.safeParse(value);
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0];
    throw new NewsletterError(400, `${path.join('.') || 'Entry'}: ${message}`);
  }
  const content = parsed.data;
  const seen = new Set();
  content.topics = content.topics.filter(topic => {
    const key = newsletterSlug(topic);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (content.coverImage && !newsletterImageId(content.coverImage)) {
    throw new NewsletterError(400, 'Select an uploaded cover image.');
  }
  content.html = sanitizeNewsletterBody(content.html);
  return content;
}

export function newsletterImageReferences(content) {
  const $ = load(content.html, {}, false);
  const images = $('img').map((_i, el) => newsletterImageId($(el).attr('src'))).get();
  const cover = newsletterImageId(content.coverImage);
  return [...new Set(cover ? [cover, ...images] : images)];
}

export async function prepareNewsletterImage(bytes) {
  if (!bytes?.length || bytes.length > maxNewsletterImageBytes) {
    throw new NewsletterError(400, 'Choose an image under 12 MB.');
  }
  try {
    const decoder = sharp(bytes, { limitInputPixels: 40_000_000 });
    const metadata = await decoder.metadata();
    if (!['jpeg', 'png', 'webp', 'avif', 'heif', 'gif'].includes(metadata.format) ||
        metadata.width <= 1 || metadata.height <= 1) throw new Error('Invalid image');
    const image = await decoder.rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
    return { id: createHash('sha256').update(image).digest('hex'), bytes: image };
  } catch {
    throw new NewsletterError(400, 'Choose a supported photo or raster image.');
  }
}
