import { load } from 'cheerio';
import sharp from 'sharp';
import {
  cleanNewsletterEmail, maxNewsletterImageBytes, newsletterBodyText, newsletterImageId, newsletterImagePath,
  newsletterSlug, prepareNewsletterImage, removeEmptyNewsletterLists, sanitizeNewsletterBody
} from './newsletterContent.js';
import {
  importPublishedNewsletter, newsletterSourceExists, readNewsletterImage, repairPublishedWixBody, storeNewsletterImage
} from './newsletterStore.js';
import { brevoNewsletterList } from './subscribeNewsletter.js';

export { brevoNewsletterList };
export const wixOrigin = 'https://www.deckfamilyfarm.com';
const wixSitemap = `${wixOrigin}/blog-posts-sitemap.xml`;
const wixBlogPath = '/farm-blog-archive';
const wixTopics = new Map([
  ['farm-news', 'Farm News'], ['people', 'People'], ['product', 'Product'],
  ['recipies', 'Recipes'], ['policies-and-procedures', 'Policies']
]);
const brevoApi = 'https://api.brevo.com/v3';
const documentLimit = 9 * 1024 * 1024;

function webUrl(input, base) {
  try {
    const url = new URL(input, base || undefined);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

export function wixPostPath(input) {
  if (!input) return null;
  const url = webUrl(input, wixOrigin);
  if (url?.origin !== wixOrigin) return null;
  try {
    const path = decodeURIComponent(url.pathname).normalize('NFC').replace(/\/$/, '');
    if (!/^\/post\/[\p{L}\p{M}\p{N}-]+$/u.test(path)) return null;
    return `/post/${encodeURIComponent(path.slice('/post/'.length))}`;
  } catch {
    return null;
  }
}

async function readRemote(url, { fetchImpl, limit = documentLimit, headers = {} }) {
  const response = await fetchImpl(url, {
    headers, redirect: 'error', signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) {
    await response.body?.cancel();
    const error = new Error(`Source returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  const length = Number(response.headers.get('content-length'));
  if (length > limit || !response.body) {
    await response.body?.cancel();
    throw new Error('Source response exceeds the permitted size or has no content.');
  }
  const parts = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    if (total > limit) throw new Error('Source response exceeds the permitted size.');
    parts.push(part);
  }
  return Buffer.concat(parts, total);
}

async function mapConcurrent(values, worker, count = 5) {
  const results = [];
  let offset = 0;
  async function next() {
    while (offset < values.length) {
      const index = offset++;
      results[index] = await worker(values[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(count, values.length) }, next));
  return results;
}

export function wixSitemapEntries(xml) {
  const $ = load(xml, { xml: true });
  return [...new Set($('urlset > url > loc').map((_i, item) => wixPostPath($(item).text().trim())).get())];
}

function absoluteLink(input, base) {
  if (!input || input.startsWith('#')) return input || '';
  try {
    const value = new URL(input, base || undefined);
    const internalPost = wixPostPath(value);
    if (internalPost) return internalPost;
    return value.href;
  } catch {
    return '';
  }
}

function externalVideo(input) {
  const url = webUrl(input);
  if (!url) return null;
  if (['www.youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname) && url.pathname.startsWith('/embed/')) {
    const id = url.pathname.split('/')[2];
    return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
  }
  if (url.hostname === 'player.vimeo.com' && /^\/video\/\d+$/.test(url.pathname)) {
    return `https://vimeo.com/${url.pathname.split('/').pop()}`;
  }
  if (url.hostname === 'video.wixstatic.com') return url.href;
  return null;
}

function wixImageSource(image) {
  const src = image.attr('src');
  if (src && !src.startsWith('data:')) return src;
  return image.attr('data-src') || image.closest('wix-image').attr('data-src') || src;
}

function wixGalleryLists($, description) {
  return description.find('ul, ol').toArray().map(element => {
    const list = $(element);
    const items = list.children('li');
    const thumbnails = list.closest('[data-hook="gallery-thumbnail-navigation"]').length > 0;
    const photos = list.is('ul[data-hook^="gallery-"]') && !thumbnails
      ? items.toArray().map(item => {
        const image = $(item).find('figure img').first();
        return {
          src: wixImageSource(image), alt: image.attr('alt') || '',
          caption: $(item).find('figcaption').first().text().trim()
        };
      })
      : null;
    return { list, tag: element.name, count: items.length, thumbnails, photos };
  });
}

function galleryFigure($, photo) {
  const figure = $('<figure>').append($('<img>').attr({ src: photo.src, alt: photo.alt }));
  if (photo.caption) figure.append($('<figcaption>').text(photo.caption));
  return figure;
}

export function parseWixPost(html, path) {
  const $ = load(html);
  const article = $('article[data-hook="post"]').first();
  const description = article.find('[data-hook="post-description"]').first();
  let metadata;
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    try {
      const item = JSON.parse($(element).text());
      if (item['@type'] === 'BlogPosting') { metadata = item; break; }
    } catch {
      // Wix can include unrelated structured data.
    }
  }
  if (!article.length || !description.length || !metadata?.headline || !metadata.datePublished ||
      (metadata.url && wixPostPath(metadata.url) !== path)) throw new Error('Published article markup or canonical URL is missing.');

  const warnings = [];
  for (const element of description.find('iframe, video, [data-hook="video-player"]').toArray()) {
    if (!$.contains(description[0], element)) continue;
    const node = $(element);
    const link = externalVideo(node.attr('src') || node.find('source').first().attr('src'));
    if (link) node.replaceWith($('<p>').append($('<a>').attr('href', link).text('Watch video')));
    else {
      warnings.push('An embedded video needs a replacement link.');
      node.remove();
    }
  }
  const lists = wixGalleryLists($, description);
  for (const { list, thumbnails, photos } of lists) {
    if (thumbnails) list.remove();
    else if (photos) {
      const gallery = $('<div class="newsletter-gallery">');
      for (const photo of photos) {
        if (photo.src) gallery.append(galleryFigure($, photo));
      }
      if (gallery.children().length) list.replaceWith(gallery);
      else list.remove();
    }
  }
  description.find('noscript, script, style, button, form, [aria-hidden="true"]:not(:has(img))').remove();
  for (const element of description.find('img').toArray()) {
    const image = $(element);
    const source = wixImageSource(image);
    if (source) image.attr('src', source);
  }

  const metaImage = Array.isArray(metadata.image) ? metadata.image[0] : metadata.image;
  const hero = article.find('[data-hook="post-hero-image"] img').first();
  const cover = [hero.attr('src'), hero.attr('data-src'), metaImage?.url, metaImage].find(
    source => typeof source === 'string' && wixPhotoSources(source).length
  ) || null;
  return {
    title: metadata.headline, summary: newsletterBodyText(metadata.description || '').slice(0, 600),
    author: metadata.author?.name || '', sourceDate: metadata.datePublished,
    cover, coverAlt: hero.attr('alt') || '', html: description.html() || '', warnings,
    lists: lists.map(({ list, ...descriptor }) => descriptor)
  };
}

export function parseWixFeed(html, categorySlug) {
  const $ = load(html);
  const warmup = JSON.parse($('#wix-warmup-data').text() || '{}');
  const data = Object.values(warmup.appsWarmupData || {}).flatMap(value => Object.entries(value));
  const payload = data.find(([key]) => key.startsWith('feed-page-'));
  const feed = payload && JSON.parse(payload[1]).feedResponse?.postFeedPage;
  if (!Array.isArray(feed?.posts?.posts)) throw new Error('Published Wix feed payload is missing.');
  const posts = feed.posts.posts;
  return {
    paths: posts.map(post => wixPostPath(post.url?.path || post.link)).filter(Boolean),
    count: posts.length,
    categoryTotal: feed.categories?.find(category => category.slug === categorySlug)?.postCount
  };
}

async function readWixListing(path, read) {
  const paths = new Set();
  const categorySlug = path.startsWith(`${wixBlogPath}/categories/`) ? path.split('/').pop() : undefined;
  for (let page = 1; page <= 100; page++) {
    const url = new URL(page === 1 ? path : `${path}/page/${page}`, wixOrigin);
    let result;
    try {
      result = parseWixFeed(await read(url), categorySlug);
    } catch (error) {
      if (!categorySlug && page > 1 && error.status === 404) break;
      throw new Error(`Wix feed ${url.pathname}: ${error.message}`, { cause: error });
    }
    const earlier = paths.size;
    for (const entry of result.paths) paths.add(entry);
    if (result.count < 20 || paths.size === earlier || paths.size >= (result.categoryTotal ?? Infinity)) break;
  }
  return paths;
}

function permittedImage(url, provider) {
  if (provider === 'wix') return url.hostname === 'static.wixstatic.com' && url.pathname.startsWith('/media/');
  return [
    'brevo.com', 'sendinblue.com', 'img.mailinblue.com', 'img.mailin.fr', 'img.sendibm1.com',
    'creative-assets.mailinblue.com', 'asset.brandfetch.io', 'sibforms.com', 'static.wixstatic.com'
  ].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

export function wixPhotoSources(src) {
  const url = webUrl(src, wixOrigin);
  if (!url || !permittedImage(url, 'wix')) return [];
  const asset = url.pathname.split('/')[2];
  if (!asset || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(asset)) return [url.href];
  const original = `${url.origin}/media/${asset}`;
  return [`${original}/v1/fit/w_1600,h_1600/file.webp`, original];
}

function localizeImages(pool, fetchImpl, provider) {
  // Deduplicate both the article cover and repeated source images within this run.
  const pending = new Map();
  return async (src, pageUrl) => {
    if (!src) return null;
    const url = webUrl(src, pageUrl);
    if (!url || !permittedImage(url, provider)) return null;
    url.hash = '';
    const sources = provider === 'wix' ? wixPhotoSources(url) : [url.href];
    const key = sources[0];
    if (!pending.has(key)) {
      const loadImage = source => readRemote(source, { fetchImpl, limit: maxNewsletterImageBytes })
        .then(bytes => storeNewsletterImage(pool, bytes));
      const operation = loadImage(key).catch(error => {
        if (!sources[1]) throw error;
        return loadImage(sources[1]);
      });
      pending.set(key, operation);
      operation.catch(() => pending.delete(key));
    }
    return pending.get(key);
  };
}

async function localizeContent({ parsed, pageUrl, getImage, provider }) {
  const $ = load(parsed.html, {}, false);
  const warnings = [...(parsed.warnings || [])];
  let missingImages = 0;
  async function image(src) {
    if (!src) return null;
    const local = await getImage(src, pageUrl).catch(() => null);
    if (!local) missingImages++;
    return local;
  }
  const bodyImages = $('img').toArray();
  // Process a post's images in order and bound total concurrent downloads by the post worker count.
  for (const element of bodyImages) {
    const node = $(element);
    const local = await image(node.attr('src'));
    if (local) node.attr('src', local);
    else if (node.attr('alt') && provider === 'wix') node.replaceWith($('<p>').text(node.attr('alt')));
    else node.remove();
  }
  for (const element of $('a').toArray()) {
    const node = $(element);
    node.attr('href', absoluteLink(node.attr('href'), pageUrl));
  }
  const coverImage = provider === 'wix' ? (await image(parsed.cover) || $('img').first().attr('src') || null) : null;
  if (missingImages) warnings.push(`${missingImages} image reference(s) could not be copied.`);
  return { content: { ...parsed, coverImage, html: sanitizeNewsletterBody($.html()) }, warnings };
}

export async function importWixNewsletter(pool, { apply, fetchImpl = fetch, onProgress = () => {} }) {
  const read = async url => (await readRemote(url, { fetchImpl })).toString('utf8');
  const sitemap = wixSitemapEntries(await read(wixSitemap));
  if (!sitemap.length) throw new Error('Wix post sitemap did not return any post URLs.');
  const fromListing = await readWixListing(wixBlogPath, read);
  const categoryResults = await mapConcurrent([...wixTopics], async ([slug, label]) => ({
    label, paths: await readWixListing(`${wixBlogPath}/categories/${slug}`, read)
  }));
  const paths = [...new Set([...sitemap, ...fromListing, ...categoryResults.flatMap(category => [...category.paths])])];
  const getImage = apply ? localizeImages(pool, fetchImpl, 'wix') : null;
  const results = await mapConcurrent(paths, async path => {
    try {
      const sourceKey = `wix:${wixOrigin}${path}`;
      if (apply && await newsletterSourceExists(pool, sourceKey)) return { path, status: 'existing' };
      const url = `${wixOrigin}${path}`;
      let parsed;
      try {
        parsed = parseWixPost(await read(url), path);
      } catch {
        // Wix occasionally returns a partial page. Retry the same public article once.
        parsed = parseWixPost(await read(url), path);
      }
      const topics = categoryResults.filter(category => category.paths.has(path)).map(category => category.label);
      const { content, warnings } = apply
        ? await localizeContent({ parsed, pageUrl: url, getImage, provider: 'wix' })
        : { content: parsed, warnings: parsed.warnings };
      const imported = apply && await importPublishedNewsletter(pool, {
        kind: 'blog', slug: decodeURIComponent(path.split('/').pop()), sourceKey, content: { ...content, topics }
      });
      return { path, status: apply ? (imported ? 'imported' : 'existing') : 'ready', topics, warnings };
    } catch (error) {
      return { path, status: 'failed', error: error.message };
    } finally {
      onProgress(path);
    }
  });
  return { discovered: paths.length, categories: categoryResults.map(({ label, paths: posts }) => ({ label, posts: posts.size })), results };
}

function photoLayout($) {
  const labels = $('img').map((_i, img) => ($(img).attr('alt') || '').trim()).get();
  const links = $('a[href]').map((_i, link) => $(link).attr('href')).get();
  return JSON.stringify([newsletterBodyText($.html()), labels, links]);
}

function sourceBodyPhotos(parsed, pageUrl) {
  const source = load(parsed.html, {}, false);
  const origins = [];
  for (const element of source('img').toArray()) {
    const image = source(element);
    const urls = wixPhotoSources(image.attr('src'));
    if (urls.length) {
      origins.push(urls);
      image.attr('src', `${newsletterImagePath}${'0'.repeat(64)}`);
    } else if (image.attr('alt')) {
      image.replaceWith(source('<p>').text(image.attr('alt')));
    } else image.remove();
  }
  for (const element of source('a').toArray()) {
    const link = source(element);
    link.attr('href', absoluteLink(link.attr('href'), pageUrl));
  }
  const sanitized = load(sanitizeNewsletterBody(source.html()), {}, false);
  return { origins, layout: photoLayout(sanitized) };
}

async function publishedWixPosts(pool) {
  const [rows] = await pool.query(
    `SELECT id, slug, revision, source_key AS sourceKey, published AS content
      FROM newsletter_entries
      WHERE kind = 'blog' AND public_date IS NOT NULL AND draft = published AND source_key LIKE 'wix:%'
      ORDER BY id`
  );
  return rows;
}

async function readWixPost(pageUrl, path, fetchImpl) {
  const loadPost = async () => parseWixPost((await readRemote(pageUrl, { fetchImpl })).toString('utf8'), path);
  return loadPost().catch(loadPost);
}

export async function repairWixGalleries(pool, { apply, fetchImpl = fetch, onProgress = () => {} }) {
  const rows = await publishedWixPosts(pool);
  const getImage = apply && localizeImages(pool, fetchImpl, 'wix');
  const results = await mapConcurrent(rows, async row => {
    try {
      const content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content;
      if (!/<(?:ul|ol)\b/i.test(content.html)) return { slug: row.slug, status: 'unchanged' };
      const probe = load(content.html, {}, false);
      if (!removeEmptyNewsletterLists(probe)) return { slug: row.slug, status: 'unchanged' };
      const path = wixPostPath(row.sourceKey.slice('wix:'.length));
      if (!path) return { slug: row.slug, status: 'held', reason: 'Invalid Wix source URL.' };
      const pageUrl = `${wixOrigin}${path}`;
      const post = await readWixPost(pageUrl, path, fetchImpl);
      const $ = load(content.html, {}, false);
      const localLists = $('ul, ol').toArray();
      if (localLists.length !== post.lists.length || post.lists.some(({ tag, count }, index) =>
        localLists[index].name !== tag || $(localLists[index]).children('li').length !== count)) {
        return { slug: row.slug, status: 'held', reason: 'The Wix source and published lists no longer match.' };
      }
      let restored = 0;
      for (const [index, { thumbnails, photos }] of post.lists.entries()) {
        const list = $(localLists[index]);
        if (thumbnails) {
          list.remove();
          continue;
        }
        if (!photos) continue;
        const gallery = $('<div class="newsletter-gallery">');
        const items = list.children('li').toArray();
        for (const [position, photo] of photos.entries()) {
          const item = $(items[position]);
          if (item.find('img[src]').length) {
            gallery.append(item.contents());
            continue;
          }
          if (!wixPhotoSources(photo.src).length) {
            if (item.text().trim()) gallery.append(item.contents());
            continue;
          }
          const src = apply ? await getImage(photo.src, pageUrl) : photo.src;
          if (!src) throw new Error('A gallery photo could not be copied from Wix.');
          const existing = item.children('figure').first();
          if (existing.length) {
            existing.prepend($('<img>').attr({ src, alt: photo.alt }));
            if (photo.caption && !existing.find('figcaption').length) {
              existing.append($('<figcaption>').text(photo.caption));
            }
            gallery.append(item.contents());
          } else gallery.append(galleryFigure($, { ...photo, src }));
          restored++;
        }
        if (gallery.children().length) list.replaceWith(gallery);
        else list.remove();
      }
      removeEmptyNewsletterLists($);
      if (apply) await repairPublishedWixBody(pool, { id: row.id, revision: row.revision, html: $.html() });
      return { slug: row.slug, status: apply ? 'repaired' : 'ready', photos: restored };
    } catch (error) {
      return { slug: row.slug, status: 'failed', error: error.message };
    } finally {
      onProgress(row.slug);
    }
  });
  return { reviewed: rows.length, results };
}

export async function repairWixBodyPhotos(pool, { apply, fetchImpl = fetch, onProgress = () => {} }) {
  const rows = await publishedWixPosts(pool);
  const sizes = new Map();
  const downloads = new Map();
  const imageSize = async bytes => {
    const { width, height } = await sharp(bytes).metadata();
    return Math.max(width || 0, height || 0);
  };
  function existingSize(id) {
    if (!sizes.has(id)) sizes.set(id, readNewsletterImage(pool, id, true).then(imageSize));
    return sizes.get(id);
  }
  function originalPhoto(urls) {
    if (!downloads.has(urls[0])) {
      const loadPhoto = async url => prepareNewsletterImage(await readRemote(url, { fetchImpl, limit: maxNewsletterImageBytes }));
      const operation = loadPhoto(urls[0]).catch(error => {
        if (!urls[1]) throw error;
        return loadPhoto(urls[1]);
      });
      downloads.set(urls[0], operation);
      operation.catch(() => downloads.delete(urls[0]));
    }
    return downloads.get(urls[0]);
  }

  const results = await mapConcurrent(rows, async row => {
    try {
      const content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content;
      const $ = load(content.html, {}, false);
      const candidates = [];
      for (const [index, element] of $('img').toArray().entries()) {
        const id = newsletterImageId($(element).attr('src'));
        if (!id) continue;
        const size = await existingSize(id);
        if (size < 480) candidates.push({ index, element, size });
      }
      if (!candidates.length) return { slug: row.slug, status: 'unchanged' };
      const path = wixPostPath(row.sourceKey.slice('wix:'.length));
      if (!path) return { slug: row.slug, status: 'held', reason: 'Invalid Wix source URL.' };
      const pageUrl = `${wixOrigin}${path}`;
      const post = await readWixPost(pageUrl, path, fetchImpl);
      const { origins, layout } = sourceBodyPhotos(post, pageUrl);
      if (origins.length !== $('img').length || layout !== photoLayout($)) {
        return { slug: row.slug, status: 'held', reason: 'The Wix article body no longer matches this publication.' };
      }
      let count = 0;
      let unavailable = 0;
      for (const { index, element, size } of candidates) {
        try {
          const image = await originalPhoto(origins[index]);
          if (await imageSize(image.bytes) < Math.max(240, size * 1.4)) continue;
          if (apply) await pool.query('INSERT IGNORE INTO newsletter_images (id, bytes) VALUES (?, ?)', [image.id, image.bytes]);
          $(element).attr('src', `${newsletterImagePath}${image.id}`);
          count++;
        } catch {
          unavailable++;
        }
      }
      if (apply && count) await repairPublishedWixBody(pool, { id: row.id, revision: row.revision, html: $.html() });
      return { slug: row.slug, status: count ? (apply ? 'repaired' : 'ready') : 'unchanged', photos: count, unavailable };
    } catch (error) {
      return { slug: row.slug, status: 'failed', error: error.message };
    } finally {
      onProgress(row.slug);
    }
  });
  return { reviewed: rows.length, results };
}

export function verifiedBrevoSend(campaign, listId) {
  if (campaign?.status !== 'sent' || campaign.type !== 'classic' ||
      !Number.isFinite(Date.parse(campaign.sentDate)) || Date.parse(campaign.sentDate) > Date.now() ||
      !campaign.recipients?.lists?.some(id => Number(id) === listId) ||
      campaign.recipients?.exclusionLists?.some(id => Number(id) === listId)) return false;
  return Boolean(campaign.statistics?.campaignStats?.some(
    stats => Number(stats.listId) === listId && Number.isInteger(Number(stats.sent)) && Number(stats.sent) > 0
  ));
}

export function prepareBrevoNewsletterContent(pool, content, { fetchImpl = fetch } = {}) {
  return localizeContent({
    parsed: { ...content, html: cleanNewsletterEmail(content.html) },
    pageUrl: '', getImage: localizeImages(pool, fetchImpl, 'brevo'), provider: 'brevo'
  });
}

function brevoReader(apiKey, fetchImpl) {
  return async path => JSON.parse(await readRemote(`${brevoApi}${path}`, {
    fetchImpl, headers: { 'api-key': apiKey, accept: 'application/json' }
  }));
}

export async function syncBrevoNewsletter(pool, { apiKey, listId, apply, fetchImpl = fetch }) {
  if (!apiKey || !Number.isSafeInteger(listId) || listId < 1) {
    throw new Error('Configure BREVO_API_KEY and BREVO_NEWSLETTER_LIST_ID.');
  }
  const read = brevoReader(apiKey, fetchImpl);
  const configured = await read(`/contacts/lists/${listId}`);
  if (Number(configured.id) !== listId || configured.name !== brevoNewsletterList) {
    throw new Error(`The Brevo list must be ${brevoNewsletterList}.`);
  }

  const results = [];
  const seen = new Set();
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const page = await read(`/emailCampaigns?type=classic&status=sent&excludeHtmlContent=true&limit=${limit}&offset=${offset}`);
    if (!Array.isArray(page.campaigns) && Number(page.count) !== 0) throw new Error('Brevo campaign listing is unavailable.');
    const campaigns = page.campaigns || [];
    for (const listed of campaigns) {
      const id = Number(listed.id);
      if (!Number.isSafeInteger(id) || id < 1 || seen.has(id)) continue;
      seen.add(id);
      if (Array.isArray(listed.recipients?.lists) && !listed.recipients.lists.some(value => Number(value) === listId)) continue;
      const sourceKey = `brevo:${id}`;
      if (pool && await newsletterSourceExists(pool, sourceKey)) {
        results.push({ id, status: 'existing' });
        continue;
      }
      try {
        const detail = await read(`/emailCampaigns/${id}`);
        if (Number(detail.id) !== id || !verifiedBrevoSend(detail, listId)) {
          results.push({ id, status: 'unverified' });
          continue;
        }
        const title = newsletterBodyText(cleanNewsletterEmail(detail.subject || '')).slice(0, 220);
        const html = cleanNewsletterEmail(detail.htmlContent || '');
        if (!title || !newsletterBodyText(html)) {
          results.push({ id, status: 'unreadable' });
          continue;
        }
        if (!apply) { results.push({ id, status: 'ready' }); continue; }
        const { content, warnings } = await prepareBrevoNewsletterContent(pool, {
          title, html: detail.htmlContent, summary: newsletterBodyText(cleanNewsletterEmail(detail.previewText || '')).slice(0, 600),
          sourceDate: new Date(detail.sentDate).toISOString()
        }, { fetchImpl });
        const slug = `${newsletterSlug(title) || 'issue'}-${id}`;
        const imported = await importPublishedNewsletter(pool, { kind: 'issue', slug, sourceKey, content });
        results.push({ id, status: imported ? 'imported' : 'existing', warnings });
      } catch (error) {
        results.push({ id, status: 'failed', error: error.message });
        if ([401, 403, 429].includes(error.status)) return results;
      }
    }
    if (campaigns.length < limit) break;
  }
  return results;
}
