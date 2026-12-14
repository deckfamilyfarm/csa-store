import React, { useEffect, useState } from 'react';
import { fetchNewsletter, newsletterBase, newsletterDate, newsletterUrl, publicNewsletterImage } from '../newsletterApi.js';
import { DeckPageHeader } from './DeckPageHeader.jsx';
import { NewsletterArticle } from './NewsletterArticle.jsx';
import { SubscribeFooter } from './SubscribeFooter.jsx';
import { buildSubscribeNavLinks, getFarmHomeUrl, getSubscribeHostUrl } from './subscribeNavigation.js';
import './newsletter.css';

function routeFor(location) {
  const path = location.pathname.slice(newsletterBase(location).length).replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || (parts.length === 1 && parts[0] === 'archive')) return { kind: 'issue' };
  if (parts.length === 1 && parts[0] === 'blog') return { kind: 'blog' };
  if (parts.length === 2) {
    try {
      const slug = decodeURIComponent(parts[1]);
      if (/^[\p{L}\p{M}\p{N}-]+$/u.test(slug)) {
        if (parts[0] === 'post') return { kind: 'blog', slug };
        if (parts[0] === 'archive') return { kind: 'issue', slug };
      }
    } catch {
      return { kind: 'issue', invalid: true };
    }
  }
  return { kind: 'issue', invalid: true };
}

function NewsletterHeader({ kind }) {
  return <>
    <DeckPageHeader homeHref={getFarmHomeUrl()} navLinks={buildSubscribeNavLinks({ newsletterCurrent: true })} />
    <div className="newsletter-header">
      <nav className="container newsletter-section-nav" aria-label="Newsletter and blog">
        <a href={newsletterUrl('issue')} aria-current={kind === 'issue' ? 'page' : undefined}>Newsletter Archive</a>
        <a href={newsletterUrl('blog')} aria-current={kind === 'blog' ? 'page' : undefined}>Blog Entries</a>
      </nav>
    </div>
  </>;
}

function IssueList({ entries }) {
  return <ul className="newsletter-issues">
    {entries.map(issue => <li key={issue.slug}>
      <a href={newsletterUrl('issue', issue.slug)}>
        <div className="newsletter-issue-copy">
          <time dateTime={issue.date}>{newsletterDate(issue.date)}</time>
          <h2>{issue.title}</h2>
          {issue.summary && <p>{issue.summary}</p>}
          {issue.sample && <span className="newsletter-sample">Local preview sample</span>}
        </div>
        <span className="newsletter-read-issue">Read full issue <span aria-hidden="true">↗</span></span>
      </a>
    </li>)}
  </ul>;
}

function BlogList({ entries }) {
  return <div className="newsletter-blog-grid">
    {entries.map(post => <article key={post.slug} className="newsletter-card">
      <a href={newsletterUrl('blog', post.slug)}>
        {post.coverImage && <img className="newsletter-card-image" src={publicNewsletterImage(post.coverImage)}
          alt={post.coverAlt || ''} loading="lazy" decoding="async" />}
        <div className="newsletter-card-content">
          {post.topics.length > 0 && <p className="newsletter-topics">{post.topics.join(' · ')}</p>}
          <h2>{post.title}</h2>
          {post.summary && <p className="newsletter-card-summary">{post.summary}</p>}
          <time dateTime={post.date}>{newsletterDate(post.date)}</time>
        </div>
      </a>
    </article>)}
  </div>;
}

function listUrl(kind, topic, page = 1) {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (page > 1) params.set('page', page);
  return newsletterUrl(kind) + (params.size ? `?${params}` : '');
}

export function NewsletterStorefront() {
  const { kind, slug, invalid } = routeFor(window.location);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const params = new URLSearchParams(window.location.search);
  const topic = kind === 'blog' ? params.get('topic') || '' : '';
  const page = Number(params.get('page') || 1);
  const title = kind === 'blog' ? 'Blog Entries' : 'Newsletter Archive';

  useEffect(() => {
    if (invalid) return undefined;
    const controller = new AbortController();
    const query = slug ? '' : `?${new URLSearchParams({ topic, page })}`;
    fetchNewsletter(kind, slug, query, controller.signal).then(setData).catch(err => {
      if (!controller.signal.aborted) setError(err);
    });
    return () => controller.abort();
  }, [kind, slug, invalid, topic, page]);

  useEffect(() => {
    document.title = `${data?.entry?.title || title} | Deck Family Farm`;
  }, [data, title]);

  const liabilityUrl = slug => new URL(`/liability/${slug}`, getSubscribeHostUrl()).href;

  return <div className="subscribe-page newsletter-site">
    <NewsletterHeader kind={kind} />
    <main id="newsletter-main">
      {!slug && !invalid && <div className={`newsletter-hero newsletter-hero-${kind}`}>
        <div className="container newsletter-hero-copy">
          <h1>{title}</h1>
          <p>{kind === 'issue' ? 'Past issues of the Full Farm CSA newsletter.' : 'Stories, recipes, and updates from Deck Family Farm.'}</p>
        </div>
      </div>}
      <div className={`newsletter-frame newsletter-main${kind === 'issue' ? ' newsletter-main-issues' : ''}`}>
        {(slug || invalid) && <a className="newsletter-back" href={newsletterUrl(kind)}>← {title}</a>}
        {invalid || error ? <p role="alert" className="newsletter-feedback">
          {invalid || error?.status === 404 ? 'This entry could not be found.' : error.message}
        </p> : !data ? <p role="status" className="newsletter-feedback">Loading…</p> : slug ?
          <NewsletterArticle entry={data.entry} kind={kind} /> : <>
            {kind === 'blog' && <nav className="newsletter-filters" aria-label="Blog topics">
              <a href={listUrl(kind, '')} aria-current={!topic ? 'page' : undefined}>All Topics</a>
              {data.topics.map(filter => <a key={filter.slug} href={listUrl(kind, filter.slug)}
                aria-current={topic === filter.slug ? 'page' : undefined}>{filter.label}</a>)}
            </nav>}
            {!data.entries.length ? <p className="newsletter-feedback">
              {kind === 'issue' ? 'No newsletter issues are available yet.' : 'No posts are available for this view.'}
            </p> : kind === 'issue' ? <IssueList entries={data.entries} /> : <BlogList entries={data.entries} />}
            {data.total > data.pageSize && <nav className="newsletter-pages" aria-label="Pages">
              {page > 1 && <a href={listUrl(kind, topic, page - 1)}>← Previous</a>}
              <span>Page {page} of {Math.ceil(data.total / data.pageSize)}</span>
              {page * data.pageSize < data.total && <a href={listUrl(kind, topic, page + 1)}>Next →</a>}
            </nav>}
          </>}
      </div>
    </main>
    <SubscribeFooter
      visitorLiabilityReleaseUrl={liabilityUrl('visitor')}
      horseLiabilityReleaseUrl={liabilityUrl('horse')}
      firearmLiabilityReleaseUrl={liabilityUrl('firearm')}
    />
  </div>;
}
