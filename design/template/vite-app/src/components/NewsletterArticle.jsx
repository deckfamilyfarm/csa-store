import React, { useEffect, useMemo, useState } from 'react';
import { newsletterBase, newsletterDate, privateNewsletterImage, publicNewsletterImage } from '../newsletterApi.js';
import { formatNewsletterIssue } from './newsletterIssueLayout.js';

export function usePrivateNewsletterImage(src, token) {
  const [image, setImage] = useState({ original: null, url: '' });
  useEffect(() => {
    if (!src || !token) return undefined;
    const controller = new AbortController();
    let created = '';
    privateNewsletterImage(src, token, controller.signal).then(url => {
      if (controller.signal.aborted) URL.revokeObjectURL(url);
      else {
        created = url;
        setImage({ original: src, url });
      }
    }).catch(() => {});
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [src, token]);
  return image.original === src ? image.url : '';
}

export function NewsletterArticle({ entry, kind, token = '' }) {
  const privateCover = usePrivateNewsletterImage(entry.coverImage, token);
  const cover = token ? privateCover : publicNewsletterImage(entry.coverImage);
  const date = newsletterDate(entry.date || entry.sourceDate);
  const issue = kind === 'issue';
  return <article className={`newsletter-article${issue ? ' newsletter-issue' : ''}`}>
    {entry.sample && <p className="newsletter-sample">Local preview sample</p>}
    <header className="newsletter-article-heading">
      {entry.topics?.length > 0 && <p className="newsletter-topics">{entry.topics.join(' · ')}</p>}
      <h1>{entry.title}</h1>
      {(date || entry.author) && <p className="newsletter-meta">
        {date && <time dateTime={entry.date || entry.sourceDate}>{date}</time>}
        {date && entry.author && ' · '}{entry.author}
      </p>}
      {entry.summary && <p className="newsletter-deck">{entry.summary}</p>}
    </header>
    {cover && <img className="newsletter-article-cover" src={cover} alt={entry.coverAlt || ''} />}
    <NewsletterBody html={entry.html} kind={kind} title={entry.title} date={date} token={token} />
  </article>;
}

function NewsletterBody({ html, kind, title, date, token }) {
  const prepared = useMemo(() => {
    const template = document.createElement('template');
    template.innerHTML = html || '';
    if (kind === 'issue') formatNewsletterIssue(template.content, { title, date });
    for (const link of template.content.querySelectorAll('a[href^="/post/"]')) {
      const base = window.location.hostname === 'admin.deckfamilyfarm.com'
        ? 'https://newsletter.deckfamilyfarm.com' : newsletterBase();
      link.setAttribute('href', base + link.getAttribute('href'));
    }
    for (const image of template.content.querySelectorAll('img[src]')) {
      const src = image.getAttribute('src');
      if (token) {
        image.dataset.newsletterSrc = src;
        image.removeAttribute('src');
      } else image.src = publicNewsletterImage(src);
    }
    return template.innerHTML;
  }, [html, kind, title, date, token]);
  const [privateBody, setPrivateBody] = useState({ original: '', html: '' });

  useEffect(() => {
    if (!token) return undefined;
    const controller = new AbortController();
    const urls = [];
    const template = document.createElement('template');
    template.innerHTML = prepared;
    const work = Array.from(template.content.querySelectorAll('img[data-newsletter-src]'), async img => {
      try {
        const url = await privateNewsletterImage(img.dataset.newsletterSrc, token, controller.signal);
        if (controller.signal.aborted) URL.revokeObjectURL(url);
        else {
          urls.push(url);
          img.src = url;
        }
      } catch { /* The stored alt text remains available on a failed image request. */ }
      delete img.dataset.newsletterSrc;
    });
    Promise.all(work).then(() => {
      if (!controller.signal.aborted) setPrivateBody({ original: prepared, html: template.innerHTML });
    });
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [prepared, token]);

  // The API sanitizes draft and published HTML before sending it to either view.
  const body = token && privateBody.original === prepared ? privateBody.html : prepared;
  return <div className="newsletter-body" dangerouslySetInnerHTML={{ __html: body }} />;
}
