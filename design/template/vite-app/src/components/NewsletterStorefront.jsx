import React, { useEffect, useState } from 'react';
import {
  blogSearchLimit, fetchLatestNewsletter, fetchNewsletter, newsletterBase, newsletterDate, newsletterHomeUrl,
  newsletterUrl, normalizeBlogSearch, publicNewsletterImage, searchBlogEntries
} from '../newsletterApi.js';
import { hostedUrl as signupUrl } from '../newsletterSignup.js';
import { isLocalStorefrontHost } from '../storefrontRouting.js';
import { DeckPageHeader } from './DeckPageHeader.jsx';
import { NewsletterArticle } from './NewsletterArticle.jsx';
import { SubscribeFooter } from './SubscribeFooter.jsx';
import { PUBLIC_NEWSLETTER_URL } from './subscribeNavigation.js';
import './newsletter.css';

function routeFor(location) {
  const path = location.pathname.slice(newsletterBase(location).length).replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  if (!parts.length) return { kind: 'issue', latest: true };
  if (parts.length === 1 && parts[0] === 'archive') return { kind: 'issue' };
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

function NewsletterHeader({ kind, latest }) {
  return <>
    <DeckPageHeader happeningsCurrent={kind === 'blog' ? 'blog' : 'newsletter'} />
    <div className="newsletter-header">
      <nav className="container newsletter-section-nav" aria-label="Newsletter and blog">
        <a href={newsletterHomeUrl()} aria-current={kind === 'issue' ? (latest ? 'page' : 'location') : undefined}>Newsletter</a>
        <a href={newsletterUrl('blog')} aria-current={kind === 'blog' ? 'page' : undefined}>Blog Entries</a>
      </nav>
    </div>
  </>;
}

function NewsletterSignupBanner() {
  if (!signupUrl) return null;
  return <aside className="newsletter-signup-banner" aria-label="Newsletter signup">
    <div className="container newsletter-signup-inner">
      <p>Get farm news, recipes, and CSA updates by email.</p>
      <a href={signupUrl}>Sign up for the newsletter <span aria-hidden="true">→</span></a>
    </div>
  </aside>;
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

function listUrl(kind, { topic, page = 1, search } = {}) {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (search) params.set('q', search);
  if (page > 1) params.set('page', page);
  return newsletterUrl(kind) + (params.size ? `?${params}` : '');
}

function BlogSearch({ topic, search }) {
  function submit(event) {
    event.preventDefault();
    const query = normalizeBlogSearch(new FormData(event.currentTarget).get('q'));
    window.location.assign(listUrl('blog', { topic, search: query }));
  }

  return <form role="search" aria-label="Blog" className="newsletter-search" method="get"
    action={newsletterUrl('blog')} onSubmit={submit}>
    <label htmlFor="blog-search">Search blog entries</label>
    {topic && <input type="hidden" name="topic" value={topic} />}
    <div className="newsletter-search-controls">
      <input id="blog-search" name="q" type="search" defaultValue={search}
        maxLength={blogSearchLimit} placeholder="Try a recipe, topic, or title" />
      <button type="submit">Search</button>
      {search && <a href={listUrl('blog', { topic })}>Clear search</a>}
    </div>
  </form>;
}

export function NewsletterStorefront() {
  const { kind, slug, invalid, latest } = routeFor(window.location);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const params = new URLSearchParams(window.location.search);
  const topic = kind === 'blog' ? params.get('topic') || '' : '';
  const page = Number(params.get('page') || 1);
  const sectionTitle = kind === 'blog' ? 'Blog Entries' : 'Newsletter Archive';
  const title = latest ? 'Latest Newsletter' : sectionTitle;
  const reading = Boolean(slug || latest);
  const blogListing = kind === 'blog' && !reading;
  const search = blogListing ? normalizeBlogSearch(params.get('q') || '') : '';
  const offerLiveNewsletter = error?.status >= 500 && isLocalStorefrontHost(window.location.hostname);

  useEffect(() => {
    if (invalid) return undefined;
    const controller = new AbortController();
    const query = reading ? '' : `?${new URLSearchParams({ topic, page })}`;
    const request = search ? searchBlogEntries(topic, page, search, controller.signal) :
      latest ? fetchLatestNewsletter(controller.signal) : fetchNewsletter(kind, slug, query, controller.signal);
    request.then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err);
    });
    return () => controller.abort();
  }, [kind, slug, invalid, latest, reading, topic, page, search]);

  useEffect(() => {
    document.title = `${data?.entry?.title || title} | Deck Family Farm`;
  }, [data, title]);


  return <div className="subscribe-page newsletter-site">
    <NewsletterHeader kind={kind} latest={latest} />
    <main id="newsletter-main">
      <NewsletterSignupBanner />
      {!reading && !invalid && <div className={`newsletter-hero newsletter-hero-${kind}`}>
        <div className="container newsletter-hero-copy">
          <h1>{title}</h1>
          <p>{kind === 'issue' ? 'Past issues of the Full Farm newsletter.' : 'Stories, recipes, and updates from Deck Family Farm.'}</p>
        </div>
      </div>}
      <div className={`newsletter-frame newsletter-main${kind === 'issue' ? ' newsletter-main-issues' : ''}`}>
        {latest ? <a className="newsletter-back" href={newsletterUrl('issue')}>Newsletter Archive →</a> :
          (slug || invalid) ? <a className="newsletter-back" href={newsletterUrl(kind)}>← {sectionTitle}</a> :
            kind === 'issue' && <a className="newsletter-back" href={newsletterHomeUrl()}>← Latest Issue</a>}
        {blogListing && <BlogSearch topic={topic} search={search} />}
        {invalid || error ? <p role="alert" className="newsletter-feedback">
          {invalid || error?.status === 404 ? 'This entry could not be found.' : error.message}
          {offerLiveNewsletter && <> <a className="newsletter-back" href={PUBLIC_NEWSLETTER_URL}>Open the live newsletter</a></>}
        </p> : !data ? <p role="status" className="newsletter-feedback">{search ? 'Searching blog entries…' : 'Loading…'}</p> : reading ?
          (data.entry ? <NewsletterArticle entry={data.entry} kind={kind} /> :
            <p className="newsletter-feedback">No newsletter issues are available yet.</p>) : <>
            {kind === 'blog' && <nav className="newsletter-filters" aria-label="Blog topics">
              <a href={listUrl(kind, { search })} aria-current={!topic ? 'page' : undefined}>All Topics</a>
              {data.topics.map(filter => <a key={filter.slug} href={listUrl(kind, { topic: filter.slug, search })}
                aria-current={topic === filter.slug ? 'page' : undefined}>{filter.label}</a>)}
            </nav>}
            {search && data.entries.length > 0 && <p role="status" className="newsletter-search-results">
              {data.total} {data.total === 1 ? 'result' : 'results'} for “{search}”
            </p>}
            {!data.entries.length ? <p role={search ? 'status' : undefined} className="newsletter-feedback">
              {search ? (data.total ? 'No search results on this page.' : `No posts match “${search}”.`) :
                kind === 'issue' ? 'No newsletter issues are available yet.' : 'No posts are available for this view.'}
            </p> : kind === 'issue' ? <IssueList entries={data.entries} /> : <BlogList entries={data.entries} />}
            {data.total > data.pageSize && <nav className="newsletter-pages" aria-label="Pages">
              {page > 1 && <a href={listUrl(kind, { topic, page: page - 1, search })}>← Previous</a>}
              <span>Page {page} of {Math.ceil(data.total / data.pageSize)}</span>
              {page * data.pageSize < data.total && <a href={listUrl(kind, { topic, page: page + 1, search })}>Next →</a>}
            </nav>}
          </>}
      </div>
    </main>
    <SubscribeFooter />
  </div>;
}
