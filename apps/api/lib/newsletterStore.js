import {
  imageIdPattern, newsletterBodyText, newsletterImagePath, newsletterImageReferences,
  newsletterSlug, normalizeNewsletterContent, NewsletterError, prepareNewsletterImage
} from './newsletterContent.js';

function json(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function editorEntry(row) {
  return {
    id: row.id, kind: row.kind, slug: row.slug, revision: row.revision,
    source: row.source_key?.split(':', 1)[0] || 'editor',
    draft: json(row.draft), published: json(row.published), date: row.date || null
  };
}

const dateSelect = "DATE_FORMAT(public_date, '%Y-%m-%dT%H:%i:%s.%fZ') AS date";
const publicPreview = `JSON_REMOVE(published, '$.html') AS content`;

function publicEntry(row) {
  const { title, summary, author, topics, coverImage, coverAlt, html, sample } = json(row.content);
  return {
    slug: row.slug, date: row.date, title, summary, author, topics, coverImage, coverAlt,
    ...(html === undefined ? {} : { html }), ...(sample ? { sample: true } : {})
  };
}

function kindValue(kind) {
  if (kind !== 'blog' && kind !== 'issue') throw new NewsletterError(404, 'Section not found.');
  return kind;
}

function revisionValue(revision) {
  if (!Number.isInteger(revision) || revision < 1) {
    throw new NewsletterError(400, 'Reload the entry before saving.');
  }
  return revision;
}

function publicationDate(content) {
  return new Date(content.sourceDate || Date.now()).toISOString().slice(0, 23).replace('T', ' ');
}

async function transaction(pool, operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function entry(connection, id, lock = false) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new NewsletterError(404, 'Entry not found.');
  const [rows] = await connection.query(
    `SELECT id, kind, slug, source_key, draft, published, revision, ${dateSelect}
       FROM newsletter_entries WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]
  );
  if (!rows.length) throw new NewsletterError(404, 'Entry not found.');
  return editorEntry(rows[0]);
}

async function verifyImageReferences(connection, content) {
  const ids = newsletterImageReferences(content);
  if (!ids.length) return ids;
  const [[row]] = await connection.query('SELECT COUNT(*) AS total FROM newsletter_images WHERE id IN (?)', [ids]);
  if (Number(row.total) !== ids.length) throw new NewsletterError(400, 'An attached image is missing.');
  return ids;
}

async function setPublicImageReferences(connection, id, content, { newEntry = false } = {}) {
  const images = content ? await verifyImageReferences(connection, content) : [];
  if (!newEntry) await connection.query('DELETE FROM newsletter_public_images WHERE entry_id = ?', [id]);
  if (images.length) {
    await connection.query('INSERT INTO newsletter_public_images (entry_id, image_id) VALUES ?',
      [images.map(image => [id, image])]);
  }
}

async function setPublication(connection, id, content, options) {
  await setPublicImageReferences(connection, id, content, options);
  await connection.query('UPDATE newsletter_entries SET published = ?, public_date = ? WHERE id = ?',
    [content ? JSON.stringify(content) : null, content ? publicationDate(content) : null, id]);
}

export async function listPublishedNewsletter(pool, { kind, topic, page = 1 }) {
  kindValue(kind);
  const pageSize = 18;
  const pageNumber = Number(page);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 10000) {
    throw new NewsletterError(400, 'Invalid page.');
  }
  const [rows] = await pool.query(
    `SELECT slug, ${dateSelect}, ${publicPreview} FROM newsletter_entries
      WHERE kind = ? AND public_date IS NOT NULL ORDER BY public_date DESC, id DESC`, [kind]
  );
  const entries = rows.map(publicEntry);
  const topics = [...new Map(entries.flatMap(item => item.topics.map(name => [newsletterSlug(name), name])))]
    .map(([slug, label]) => ({ slug, label })).sort((a, b) => a.label.localeCompare(b.label));
  const filtered = topic ? entries.filter(item => item.topics.some(name => newsletterSlug(name) === topic)) : entries;
  return { entries: filtered.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), topics, total: filtered.length, pageSize };
}

export async function getPublishedNewsletter(pool, kind, slug) {
  kindValue(kind);
  const [rows] = await pool.query(
    `SELECT slug, ${dateSelect}, published AS content FROM newsletter_entries
      WHERE kind = ? AND slug = ? AND public_date IS NOT NULL`, [kind, slug]
  );
  if (!rows.length) throw new NewsletterError(404, 'Entry not found.');
  return publicEntry(rows[0]);
}

export async function getLatestPublishedIssue(pool) {
  const [[row]] = await pool.query(
    `SELECT slug, ${dateSelect}, published AS content FROM newsletter_entries
      WHERE kind = 'issue' AND public_date IS NOT NULL
      ORDER BY public_date DESC, id DESC LIMIT 1`
  );
  return row ? publicEntry(row) : null;
}

export async function listEditorNewsletter(pool, kind) {
  kindValue(kind);
  const [rows] = await pool.query(
    `SELECT id, slug, revision, source_key, ${dateSelect},
      JSON_UNQUOTE(JSON_EXTRACT(draft, '$.title')) AS title,
      JSON_UNQUOTE(JSON_EXTRACT(draft, '$.sourceDate')) AS sourceDate,
      (published IS NOT NULL AND draft = published) AS current
      FROM newsletter_entries WHERE kind = ?
      ORDER BY COALESCE(public_date, NULLIF(sourceDate, 'null')) DESC, id DESC`, [kind]);
  return rows.map(row => ({
    id: row.id, slug: row.slug, revision: row.revision, title: row.title, date: row.date,
    sourceDate: row.sourceDate === 'null' ? null : row.sourceDate,
    status: row.date ? (row.current ? 'Published' : 'Draft changes') : (kind === 'issue' ? 'Hidden' : 'Draft'),
    source: row.source_key?.split(':', 1)[0] || 'editor'
  }));
}

export const getEditorNewsletter = (pool, id) => entry(pool, id);

export async function saveEditorNewsletter(pool, { id, revision, content }) {
  return transaction(pool, async connection => {
    if (id == null) {
      const draft = normalizeNewsletterContent({ ...content, sourceDate: null, sample: false });
      await verifyImageReferences(connection, draft);
      const slug = newsletterSlug(draft.title) || 'entry';
      const [result] = await connection.query(
        "INSERT INTO newsletter_entries (kind, slug, draft) VALUES ('blog', UUID(), ?)", [JSON.stringify(draft)]
      );
      try {
        await connection.query('UPDATE newsletter_entries SET slug = ? WHERE id = ?', [slug, result.insertId]);
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        // The reserved 150-character base leaves space for the unique suffix.
        await connection.query('UPDATE newsletter_entries SET slug = ? WHERE id = ?',
          [`${slug.slice(0, 145)}-post-${result.insertId}`, result.insertId]);
      }
      return entry(connection, result.insertId);
    }
    const current = await entry(connection, id, true);
    if (current.revision !== revisionValue(revision)) throw new NewsletterError(409, 'This entry changed. Reload it before saving.');
    const editable = current.kind === 'issue'
      ? { ...current.draft, title: content?.title, summary: content?.summary }
      : { ...content, sourceDate: current.draft.sourceDate, sample: false };
    const draft = normalizeNewsletterContent(editable);
    await verifyImageReferences(connection, draft);
    await connection.query('UPDATE newsletter_entries SET draft = ?, revision = revision + 1 WHERE id = ?',
      [JSON.stringify(draft), id]);
    return entry(connection, id);
  });
}

export async function publishEditorNewsletter(pool, { id, revision, publish }) {
  if (typeof publish !== 'boolean') throw new NewsletterError(400, 'Specify whether to publish the entry.');
  return transaction(pool, async connection => {
    const current = await entry(connection, id, true);
    if (current.revision !== revisionValue(revision)) throw new NewsletterError(409, 'This entry changed. Reload it before publishing.');
    const content = current.draft;
    if (publish && !newsletterBodyText(content.html) && !newsletterImageReferences(content).length) {
      throw new NewsletterError(400, 'Add some content before publishing.');
    }
    if (publish && current.kind === 'blog' && !content.sourceDate) content.sourceDate = current.date || new Date().toISOString();
    if (publish) {
      await connection.query('UPDATE newsletter_entries SET draft = ?, revision = revision + 1 WHERE id = ?',
        [JSON.stringify(content), id]);
    } else {
      await connection.query('UPDATE newsletter_entries SET revision = revision + 1 WHERE id = ?', [id]);
    }
    await setPublication(connection, id, publish ? content : null);
    return entry(connection, id);
  });
}

export async function newsletterSourceExists(pool, sourceKey) {
  const [rows] = await pool.query('SELECT id FROM newsletter_entries WHERE source_key = ?', [sourceKey]);
  return rows.length > 0;
}

export async function repairPublishedWixBody(pool, { id, revision, html }) {
  return transaction(pool, async connection => {
    const current = await entry(connection, id, true);
    if (current.kind !== 'blog' || current.source !== 'wix' || !current.published ||
        current.revision !== revision || JSON.stringify(current.draft) !== JSON.stringify(current.published)) {
      throw new NewsletterError(409, 'The published Wix post changed or has unpublished edits.');
    }
    const content = normalizeNewsletterContent({ ...current.published, html });
    await setPublicImageReferences(connection, id, content);
    const snapshot = JSON.stringify(content);
    await connection.query(
      'UPDATE newsletter_entries SET draft = ?, published = ?, revision = revision + 1 WHERE id = ?',
      [snapshot, snapshot, id]
    );
    return entry(connection, id);
  });
}

export async function importPublishedNewsletter(pool, { kind, slug, sourceKey, content }) {
  kindValue(kind);
  return transaction(pool, async connection => {
    const draft = normalizeNewsletterContent(content);
    if (!draft.sourceDate || (!newsletterBodyText(draft.html) && !newsletterImageReferences(draft).length)) {
      throw new NewsletterError(400, 'Import is missing a date or readable content.');
    }
    let result;
    try {
      [result] = await connection.query(
        'INSERT INTO newsletter_entries (kind, slug, source_key, draft) VALUES (?, ?, ?, ?)',
        [kind, slug, sourceKey, JSON.stringify(draft)]
      );
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const [matches] = await connection.query('SELECT id FROM newsletter_entries WHERE source_key = ? FOR UPDATE', [sourceKey]);
      if (!matches.length) throw new NewsletterError(409, `Slug already in use: ${slug}`);
      return false;
    }
    await setPublication(connection, result.insertId, draft, { newEntry: true });
    return true;
  });
}

export async function storeNewsletterImage(pool, bytes) {
  const image = await prepareNewsletterImage(bytes);
  await pool.query('INSERT IGNORE INTO newsletter_images (id, bytes) VALUES (?, ?)', [image.id, image.bytes]);
  return `${newsletterImagePath}${image.id}`;
}

export async function readNewsletterImage(pool, id, privateAccess) {
  if (!imageIdPattern.test(id)) throw new NewsletterError(404, 'Image not found.');
  const [rows] = await pool.query(
    `SELECT bytes FROM newsletter_images WHERE id = ?${privateAccess ? '' :
      ' AND EXISTS (SELECT 1 FROM newsletter_public_images WHERE image_id = ?)'}`, privateAccess ? [id] : [id, id]
  );
  if (!rows.length) throw new NewsletterError(404, 'Image not found.');
  return rows[0].bytes;
}
