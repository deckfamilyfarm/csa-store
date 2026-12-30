import { z } from 'zod';
import { imageIdPattern, newsletterSlug, prepareNewsletterImage } from './newsletterContent.js';

const eventInput = z.object({
  title: z.string().trim().min(1).max(150),
  start: z.string().datetime(),
  end: z.string().datetime().nullable(),
  venue: z.string().trim().min(1).max(240),
  summary: z.string().trim().max(500),
  description: z.string().trim().max(24000),
  coverId: z.string().regex(imageIdPattern).nullable()
}).refine(event => !event.end || Date.parse(event.end) > Date.parse(event.start), {
  path: ['end'], message: 'End must be after the start time.'
});

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

export async function migrateFarmEvents(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS farm_event_images (
    id CHAR(64) CHARACTER SET ascii PRIMARY KEY,
    bytes MEDIUMBLOB NOT NULL
  ) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS farm_events (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(150) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    draft JSON NOT NULL,
    published JSON NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 1
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  return checkFarmEvents(pool);
}

export async function checkFarmEvents(pool) {
  const names = ['farm_events', 'farm_event_images'];
  const [rows] = await pool.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [names]);
  const missing = names.filter(name => !rows.some(row => row.name === name));
  return { ready: missing.length === 0, missing };
}

function parseEvent(input) {
  const result = eventInput.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw problem(400, issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid event.');
  }
  return result.data;
}

const json = value => typeof value === 'string' ? JSON.parse(value) : value;
const eventSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const imagePath = id => id ? `/api/events/images/${id}` : undefined;

function publicEvent(row) {
  const { coverId, ...event } = json(row.published);
  return { ...event, path: `/event-details/${row.slug}`, cover: imagePath(coverId) };
}

function editorEvent(row) {
  const draft = json(row.draft);
  const published = json(row.published);
  return {
    id: row.id, slug: row.slug, revision: row.revision, draft,
    published: Boolean(published),
    hasDraftChanges: Boolean(published && Object.keys(draft).some(key => draft[key] !== published[key]))
  };
}

export async function listPublicFarmEvents(pool, slug) {
  if (slug && !eventSlug.test(slug)) throw problem(404, 'Event not found.');
  const [rows] = slug
    ? await pool.query('SELECT slug, published FROM farm_events WHERE slug = ? AND published IS NOT NULL', [slug])
    : await pool.query('SELECT slug, published FROM farm_events WHERE published IS NOT NULL');
  if (slug) {
    if (!rows.length) throw problem(404, 'Event not found.');
    return publicEvent(rows[0]);
  }
  return rows.map(publicEvent);
}

export async function listEditorFarmEvents(pool) {
  const [rows] = await pool.query('SELECT id, slug, revision, draft, published FROM farm_events ORDER BY id DESC');
  return rows.map(editorEvent);
}

export async function saveFarmEvent(pool, { id, revision, event, publication, photo }) {
  const draft = parseEvent(event);
  if (!['draft', 'publish', 'unpublish'].includes(publication)) throw problem(400, 'Choose a publication action.');
  if (id !== null && (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(revision) || revision < 1)) {
    throw problem(400, 'Reload the event before saving.');
  }
  if (photo) draft.coverId = photo.id;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    let row;
    if (id !== null) {
      const [[current]] = await connection.query('SELECT id, slug, revision, draft, published FROM farm_events WHERE id = ? FOR UPDATE', [id]);
      if (!current) throw problem(404, 'Event not found.');
      if (current.revision !== revision) throw problem(409, 'This event has changed. Reload it before saving.');
      row = current;
    }
    if (photo) await connection.query('INSERT IGNORE INTO farm_event_images (id, bytes) VALUES (?, ?)', [photo.id, photo.bytes]);
    else if (draft.coverId && draft.coverId !== json(row?.draft)?.coverId) {
      throw problem(400, 'Choose a photo from your computer.');
    }

    const published = publication === 'publish' ? draft : publication === 'unpublish' ? null : json(row?.published) || null;
    const values = [JSON.stringify(draft), published && JSON.stringify(published)];
    if (row) {
      await connection.query('UPDATE farm_events SET draft = ?, published = ?, revision = revision + 1 WHERE id = ?', [...values, id]);
    } else {
      const slug = newsletterSlug(draft.title);
      if (!slug) throw problem(400, 'Enter an event title with a letter or number.');
      const [inserted] = await connection.query('INSERT INTO farm_events (slug, draft, published) VALUES (?, ?, ?)', [slug, ...values]);
      id = inserted.insertId;
    }
    const [[saved]] = await connection.query('SELECT id, slug, revision, draft, published FROM farm_events WHERE id = ?', [id]);
    await connection.commit();
    return editorEvent(saved);
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw problem(409, 'An event already uses this title’s URL. Use a more specific title.');
    throw error;
  } finally {
    connection.release();
  }
}

export async function importFarmEvent(pool, slug, event, photoBytes) {
  if (typeof slug !== 'string' || slug.length > 150 || !eventSlug.test(slug)) throw problem(400, 'Invalid archived event URL.');
  const photo = photoBytes ? await prepareNewsletterImage(photoBytes) : null;
  const content = JSON.stringify(parseEvent({ ...event, coverId: photo?.id || null }));
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (photo) await connection.query('INSERT IGNORE INTO farm_event_images (id, bytes) VALUES (?, ?)', [photo.id, photo.bytes]);
    const [inserted] = await connection.query('INSERT IGNORE INTO farm_events (slug, draft, published) VALUES (?, ?, ?)', [slug, content, content]);
    if (inserted.affectedRows) await connection.commit();
    else await connection.rollback();
    return Boolean(inserted.affectedRows);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function readFarmEventImage(pool, id, privateAccess = false) {
  if (!imageIdPattern.test(id)) throw problem(404, 'Photo not found.');
  const [[row]] = await pool.query(`SELECT bytes FROM farm_event_images WHERE id = ? ${privateAccess ? '' :
    "AND EXISTS (SELECT 1 FROM farm_events WHERE published->>'$.coverId' = farm_event_images.id)"}`, [id]);
  if (!row) throw problem(404, 'Photo not found.');
  return row.bytes;
}
