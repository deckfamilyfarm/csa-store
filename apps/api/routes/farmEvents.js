import { Router } from 'express';
import multer from 'multer';
import { getPool } from '../db.js';
import { requireAdminPermission } from '../middleware/auth.js';
import { maxNewsletterImageBytes, prepareNewsletterImage } from '../lib/newsletterContent.js';
import { listEditorFarmEvents, listPublicFarmEvents, readFarmEventImage, saveFarmEvent } from '../lib/farmEventStore.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: maxNewsletterImageBytes, fields: 1 } });

export function createFarmEventRouters() {
  const publicRouter = Router();
  const adminRouter = Router();
  adminRouter.use(requireAdminPermission('event_editor'));

  const respond = operation => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      await operation(getPool(), req, res);
    } catch (error) {
      if (error.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ error: 'Events storage has not been installed.' });
      if (error.status && error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  };

  const image = privateAccess => respond(async (pool, req, res) => {
    const bytes = await readFarmEventImage(pool, req.params.id, privateAccess);
    res.set('X-Content-Type-Options', 'nosniff').type('image/webp').send(bytes);
  });

  publicRouter.get('/', respond(async (pool, _req, res) => res.json({ events: await listPublicFarmEvents(pool) })));
  publicRouter.get('/images/:id', image(false));
  publicRouter.get('/:slug', respond(async (pool, req, res) => res.json({ event: await listPublicFarmEvents(pool, req.params.slug) })));

  adminRouter.get('/', respond(async (pool, _req, res) => res.json({ events: await listEditorFarmEvents(pool) })));
  adminRouter.get('/images/:id', image(true));

  const save = respond(async (pool, req, res) => {
    let fields;
    try { fields = JSON.parse(req.body?.payload); } catch { return res.status(400).json({ error: 'Invalid event data.' }); }
    if (!fields || typeof fields !== 'object') return res.status(400).json({ error: 'Invalid event data.' });
    const photo = req.file ? await prepareNewsletterImage(req.file.buffer) : null;
    const id = req.params.id === undefined ? null : Number(req.params.id);
    const event = await saveFarmEvent(pool, { event: fields.event, revision: fields.revision, publication: fields.publication, id, photo });
    res.status(id === null ? 201 : 200).json({ event });
  });
  adminRouter.post('/', upload.single('photo'), save);
  adminRouter.put('/:id', upload.single('photo'), save);
  adminRouter.use((error, _req, res, next) => {
    if (error instanceof multer.MulterError) return res.status(400).json({ error: 'Choose a single photo under 12 MB.' });
    next(error);
  });

  return { publicRouter, adminRouter };
}
