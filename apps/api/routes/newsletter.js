import { Router } from 'express';
import multer from 'multer';
import { getPool } from '../db.js';
import { requireAdminPermission } from '../middleware/auth.js';
import { maxNewsletterImageBytes, NewsletterError, prepareNewsletterImage } from '../lib/newsletterContent.js';
import { listNewsletterFarmMedia, readNewsletterFarmMedia } from '../lib/newsletterFarmMedia.js';
import {
  getEditorNewsletter, getLatestPublishedIssue, getPublishedNewsletter, listEditorNewsletter, listPublishedNewsletter,
  publishEditorNewsletter, readNewsletterImage, saveEditorNewsletter, storeNewsletterImage
} from '../lib/newsletterStore.js';

const uploads = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: maxNewsletterImageBytes } });

export function createNewsletterRouters(poolForRequest = getPool, {
  farmMediaDirectory = process.env.NEWSLETTER_FARM_MEDIA_DIR
} = {}) {
  const publicRouter = Router();
  const adminRouter = Router();
  adminRouter.use(requireAdminPermission('blog_newsletter_editor'));

  function handler(operation) {
    return async (req, res, next) => {
      try {
        await operation(poolForRequest(), req, res);
      } catch (error) {
        if (error instanceof NewsletterError) return res.status(error.status).json({ error: error.message });
        if (error.code === 'ER_NO_SUCH_TABLE') {
          return res.status(503).json({ error: 'Newsletter storage has not been installed.' });
        }
        next(error);
      }
    };
  }

  function image(privateAccess) {
    return handler(async (pool, req, res) => {
      const bytes = await readNewsletterImage(pool, req.params.id, privateAccess);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', privateAccess ? 'private, no-store' : 'public, max-age=0, must-revalidate');
      res.type('image/webp').send(bytes);
    });
  }

  publicRouter.get('/images/:id', image(false));
  publicRouter.get('/latest-issue', handler(async (pool, _req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ entry: await getLatestPublishedIssue(pool) });
  }));
  publicRouter.get('/entries/:kind', handler(async (pool, req, res) => {
    res.json(await listPublishedNewsletter(pool, { kind: req.params.kind, topic: req.query.topic, page: req.query.page }));
  }));
  publicRouter.get('/entries/:kind/:slug', handler(async (pool, req, res) => {
    res.json({ entry: await getPublishedNewsletter(pool, req.params.kind, req.params.slug) });
  }));

  adminRouter.get('/images/:id', image(true));
  adminRouter.post('/images', uploads.single('file'), handler(async (pool, req, res) => {
    res.status(201).json({ url: await storeNewsletterImage(pool, req.file?.buffer) });
  }));
  adminRouter.get('/farm-media', handler(async (_pool, req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await listNewsletterFarmMedia(farmMediaDirectory, req.query.search));
  }));
  adminRouter.get('/farm-media/preview', handler(async (_pool, req, res) => {
    const bytes = await readNewsletterFarmMedia(farmMediaDirectory, req.query.name);
    const image = await prepareNewsletterImage(bytes);
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type('image/webp').send(image.bytes);
  }));
  adminRouter.post('/farm-media', handler(async (pool, req, res) => {
    const bytes = await readNewsletterFarmMedia(farmMediaDirectory, req.body?.name);
    res.status(201).json({ url: await storeNewsletterImage(pool, bytes) });
  }));
  adminRouter.get('/entries', handler(async (pool, req, res) => {
    res.json({ entries: await listEditorNewsletter(pool, req.query.kind) });
  }));
  adminRouter.get('/entries/:id', handler(async (pool, req, res) => {
    res.json({ entry: await getEditorNewsletter(pool, Number(req.params.id)) });
  }));
  adminRouter.post('/entries', handler(async (pool, req, res) => {
    res.status(201).json({ entry: await saveEditorNewsletter(pool, { content: req.body?.content }) });
  }));
  adminRouter.put('/entries/:id', handler(async (pool, req, res) => {
    res.json({ entry: await saveEditorNewsletter(pool, {
      id: Number(req.params.id), revision: req.body?.revision, content: req.body?.content
    }) });
  }));
  adminRouter.post('/entries/:id/publication', handler(async (pool, req, res) => {
    res.json({ entry: await publishEditorNewsletter(pool, {
      id: Number(req.params.id), revision: req.body?.revision, publish: req.body?.publish
    }) });
  }));
  adminRouter.use((error, _req, res, next) => {
    if (error instanceof multer.MulterError) return res.status(400).json({ error: 'Choose a single image under 12 MB.' });
    next(error);
  });

  return { publicRouter, adminRouter };
}
