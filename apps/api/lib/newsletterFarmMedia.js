import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { maxNewsletterImageBytes, NewsletterError } from './newsletterContent.js';

const farmImageExtension = /\.(?:jpe?g|png|webp|avif|gif)$/i;

function isFarmImage(name) {
  return typeof name === 'string' && name === basename(name) && !name.startsWith('.') &&
    !/[\\\x00-\x1f]/.test(name) && farmImageExtension.test(name);
}

function unavailable(error) {
  return ['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'].includes(error.code);
}

export async function listNewsletterFarmMedia(directory, search) {
  if (!directory) return { configured: false, images: [], total: 0 };
  const query = String(search || '').trim().toLowerCase();
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (unavailable(error)) throw new NewsletterError(503, 'The farm media folder is unavailable.');
    throw error;
  }
  const images = entries.filter(entry => entry.isFile() && isFarmImage(entry.name) &&
    entry.name.toLowerCase().includes(query)).map(entry => entry.name);
  images.sort((left, right) => left.localeCompare(right));
  return { configured: true, images: images.slice(0, 50), total: images.length };
}

export async function readNewsletterFarmMedia(directory, name) {
  if (!directory || !isFarmImage(name)) throw new NewsletterError(404, 'Farm image not found.');
  let file;
  try {
    file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile()) throw new NewsletterError(404, 'Farm image not found.');
    if (!info.size || info.size > maxNewsletterImageBytes) {
      throw new NewsletterError(400, 'Choose a farm image under 12 MB.');
    }
    const bytes = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== bytes.length) throw new NewsletterError(409, 'The farm image changed. Select it again.');
    return bytes;
  } catch (error) {
    if (unavailable(error)) throw new NewsletterError(404, 'Farm image not found.');
    throw error;
  } finally {
    await file?.close();
  }
}
