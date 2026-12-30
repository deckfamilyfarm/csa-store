import { Router } from 'express';
import { z } from 'zod';
import { sendOperationalEmail } from '../lib/email.js';

const generalInbox = 'info@deckfamilyfarm.com';
const topics = {
  general: { to: generalInbox, subject: 'General farm inquiry' },
  education: { to: generalInbox, subject: 'Farm Education inquiry' },
  dogs: { to: generalInbox, subject: 'Farm Dogs inquiry' },
  csa: { to: 'fullfarmcsa@deckfamilyfarm.com', subject: 'Full Farm CSA inquiry' }
};
const inquiry = z.object({
  topic: z.enum(['general', 'education', 'dogs', 'csa']),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  message: z.string().trim().min(1).max(4000),
  website: z.string().max(255).optional()
});

export function createFarmContactRouter({ send = sendOperationalEmail } = {}) {
  const router = Router();
  let windowStart = 0;
  let attempts = 0;

  router.post('/', async (req, res) => {
    if (req.get('Sec-Fetch-Site') === 'cross-site') return res.sendStatus(403);
    const result = inquiry.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: 'Choose a topic and check your name, email and message.' });
    const { name, email, message, topic, website } = result.data;
    if (website) return res.status(202).json({ ok: true });
    if (process.env.CSA_LOCAL_ONLY === 'true') {
      return res.status(503).json({ error: 'The isolated preview does not send email.' });
    }
    const now = Date.now();
    if (now - windowStart >= 10 * 60 * 1000) {
      windowStart = now;
      attempts = 0;
    }
    if (attempts >= 30) return res.status(429).json({ error: 'The form is busy. Please try again in a few minutes.' });
    attempts += 1;

    try {
      await send({ ...topics[topic], replyTo: email, text: `From: ${name} (${email})\n\n${message}` });
      return res.status(202).json({ ok: true });
    } catch {
      return res.status(503).json({ error: 'Your message could not be sent. Please try again or email us directly.' });
    }
  });

  return router;
}
