import React, { useEffect, useState } from 'react';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { adminGet, adminPost, adminPut } from '../adminApi.js';
import { newsletterDate, newsletterUrl, previewNewsletterFarmImage, uploadNewsletterImage } from '../newsletterApi.js';
import { NewsletterArticle, usePrivateNewsletterImage } from './NewsletterArticle.jsx';
import './newsletter.css';

const initialDraft = { title: '', summary: '', author: '', topics: [], coverImage: null, coverAlt: '', html: '' };
const commonTopics = ['Farm News', 'People', 'Product', 'Recipes', 'Policies'];
const apiPath = 'newsletter/entries';
const farmMediaPath = 'newsletter/farm-media';

function FarmImagePicker({ token, disabled, onUse, onError }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [result, setResult] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setName('');
    adminGet(`${farmMediaPath}?${new URLSearchParams({ search: query })}`, token)
      .then(data => { if (active) setResult(data); })
      .catch(error => {
        if (active) {
          setResult(null);
          onError(error.message);
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, query, onError]);

  useEffect(() => {
    setPreview(null);
    setPreviewError('');
    if (!name) return;
    const controller = new AbortController();
    let objectUrl;
    previewNewsletterFarmImage(name, token, controller.signal).then(url => {
      if (controller.signal.aborted) {
        URL.revokeObjectURL(url);
        return;
      }
      objectUrl = url;
      setPreview({ name, url });
    }).catch(error => {
      if (!controller.signal.aborted) setPreviewError(error.message);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [name, token]);

  async function useImage() {
    setImporting(true);
    onError('');
    try {
      const { url } = await adminPost(farmMediaPath, token, { name });
      onUse(url);
    } catch (error) {
      onError(error.message);
    } finally {
      setImporting(false);
    }
  }

  if (result?.configured === false) return <p>A farm media folder has not been configured.</p>;
  return <div className="admin-newsletter-toolbar" role="group" aria-label="Farm media">
    <label>Search farm media <input value={search} disabled={disabled || importing}
      onChange={event => setSearch(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          setQuery(search.trim());
        }
      }} /></label>
    <button type="button" disabled={disabled || importing} onClick={() => setQuery(search.trim())}>Search</button>
    {loading ? <span role="status">Loading farm images…</span> : result?.images.length ? <>
      <label>Farm image <select value={name} disabled={disabled || importing}
        onChange={event => setName(event.target.value)}>
        <option value="">Choose an image</option>
        {result.images.map(image => <option key={image} value={image}>{image}</option>)}
      </select></label>
      {result.total > result.images.length && <span>Showing {result.images.length} of {result.total}. Search by filename for more.</span>}
      {preview?.name === name && <img src={preview.url} alt="Selected farm image" width="160" />}
      {previewError && <span role="status">{previewError}</span>}
      <button type="button" disabled={disabled || importing || !name || preview?.name !== name} onClick={useImage}>
        {importing ? 'Adding image…' : 'Use image'}
      </button>
    </> : result && <span>No matching farm images.</span>}
  </div>;
}

function EditorImage({ node, extension }) {
  const src = usePrivateNewsletterImage(node.attrs.src, extension.options.previewToken);
  return <NodeViewWrapper>
    {src ? <img src={src} alt={node.attrs.alt || ''} /> : <span>{node.attrs.alt || 'Image'}</span>}
  </NodeViewWrapper>;
}

const UploadedImage = Image.extend({
  addOptions() { return { ...this.parent?.(), previewToken: '' }; },
  addNodeView() { return ReactNodeViewRenderer(EditorImage); }
});

const formatting = [
  { key: 'paragraph', label: 'Paragraph', active: 'paragraph', run: chain => chain.setParagraph() },
  { key: 'heading', label: 'Heading', active: 'heading', run: chain => chain.toggleHeading({ level: 2 }) },
  { key: 'bold', label: 'Bold', active: 'bold', run: chain => chain.toggleBold() },
  { key: 'italic', label: 'Italic', active: 'italic', run: chain => chain.toggleItalic() },
  { key: 'underline', label: 'Underline', active: 'underline', run: chain => chain.toggleUnderline() },
  { key: 'list', label: 'Bullets', active: 'bulletList', run: chain => chain.toggleBulletList() },
  { key: 'numbers', label: 'Numbered list', active: 'orderedList', run: chain => chain.toggleOrderedList() },
  { key: 'quote', label: 'Quote', active: 'blockquote', run: chain => chain.toggleBlockquote() }
];

function RichNewsletterEditor({ token, html, onChange, disabled, onError }) {
  const [attachment, setAttachment] = useState('');
  const [attachmentValue, setAttachmentValue] = useState('');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, defaultProtocol: 'https' } }),
      UploadedImage.configure({ previewToken: token }),
      TableKit
    ],
    content: html,
    editorProps: { attributes: { 'aria-label': 'Post body', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: current }) => onChange(current.getHTML())
  });
  const pressed = useEditorState({
    editor, selector: ({ editor: current }) => formatting.map(tool => Boolean(current?.isActive(tool.active)))
  });

  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);

  if (!editor) return <p>Opening editor…</p>;

  function openAttachment(kind) {
    setAttachment(kind);
    setFile(null);
    setAttachmentValue(kind === 'link' ? editor.getAttributes('link').href || '' : '');
  }

  async function addAttachment() {
    if (attachment === 'link') {
      const href = attachmentValue.trim();
      if (href) {
        if (!editor.chain().focus().extendMarkRange('link').setLink({ href }).run()) {
          onError('Enter a valid link.');
          return;
        }
      } else editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setAttachment('');
      return;
    }
    if (!file) return;
    setUploading(true);
    onError('');
    try {
      const src = await uploadNewsletterImage(file, token);
      editor.chain().focus().setImage({ src, alt: attachmentValue.trim() }).run();
      setAttachment('');
    } catch (error) {
      onError(error.message);
    } finally {
      setUploading(false);
    }
  }

  return <div className="admin-newsletter-editor">
    <div className="admin-newsletter-toolbar" role="group" aria-label="Post formatting">
      {formatting.map((tool, index) => <button type="button" key={tool.key} disabled={disabled}
        onMouseDown={event => event.preventDefault()} aria-pressed={pressed?.[index] || false}
        onClick={() => tool.run(editor.chain().focus()).run()}>{tool.label}</button>)}
      <button type="button" disabled={disabled} onClick={() => openAttachment('link')}>Link</button>
      <button type="button" disabled={disabled} onClick={() => openAttachment('image')}>Image</button>
      <button type="button" disabled={disabled} onClick={() => openAttachment('farm')}>Farm image</button>
      <button type="button" disabled={disabled} onClick={() => editor.chain().focus().undo().run()}>Undo</button>
      <button type="button" disabled={disabled} onClick={() => editor.chain().focus().redo().run()}>Redo</button>
    </div>
    {attachment && <div className="admin-newsletter-toolbar" role="group" aria-label={attachment === 'link' ? 'Add link' : 'Insert image'}>
      {attachment === 'image' && <label>Image file <input type="file" accept="image/*" onChange={event => setFile(event.target.files[0])} /></label>}
      <label>{attachment === 'link' ? 'Link URL' : 'Image description'} <input value={attachmentValue}
        onChange={event => setAttachmentValue(event.target.value)} /></label>
      {attachment === 'farm' ? <FarmImagePicker token={token} disabled={disabled} onError={onError}
        onUse={src => {
          editor.chain().focus().setImage({ src, alt: attachmentValue.trim() }).run();
          setAttachment('');
        }} /> : <button type="button" onClick={addAttachment} disabled={uploading || disabled || (attachment === 'image' && !file)}>
        {uploading ? 'Uploading…' : attachment === 'link' ? (attachmentValue ? 'Apply link' : 'Remove link') : 'Insert image'}
      </button>}
      <button type="button" onClick={() => setAttachment('')} disabled={uploading}>Cancel</button>
    </div>}
    <EditorContent editor={editor} />
  </div>;
}

function CoverImageField({ token, draft, disabled, update, onError }) {
  const src = usePrivateNewsletterImage(draft.coverImage, token);
  const [uploading, setUploading] = useState(false);
  const [choosingFarmImage, setChoosingFarmImage] = useState(false);

  async function changeFile(event) {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    setUploading(true);
    onError('');
    try {
      update('coverImage', await uploadNewsletterImage(file, token));
    } catch (error) {
      onError(error.message);
    } finally {
      setUploading(false);
      input.value = '';
    }
  }

  return <fieldset className="admin-newsletter-file" disabled={disabled || uploading}>
    <legend>Cover image</legend>
    {src && <img src={src} alt={draft.coverAlt} />}
    <label>{uploading ? 'Uploading cover…' : 'Choose cover image'} <input type="file" accept="image/*" onChange={changeFile} /></label>
    <button type="button" onClick={() => setChoosingFarmImage(show => !show)} aria-expanded={choosingFarmImage}>
      {choosingFarmImage ? 'Close farm media' : 'Choose from farm media'}
    </button>
    {choosingFarmImage && <FarmImagePicker token={token} disabled={disabled || uploading} onError={onError}
      onUse={url => {
        update('coverImage', url);
        setChoosingFarmImage(false);
      }} />}
    {draft.coverImage && <>
      <label>Cover image description <input maxLength={300} value={draft.coverAlt} onChange={event => update('coverAlt', event.target.value)} /></label>
      <button type="button" onClick={() => update('coverImage', null)}>Remove cover</button>
    </>}
  </fieldset>;
}

function TopicFields({ value, disabled, onChange }) {
  const topics = value.split(',').map(item => item.trim()).filter(Boolean);
  return <fieldset disabled={disabled}>
    <legend>Topics</legend>
    <div className="admin-newsletter-toolbar">
      {commonTopics.map(topic => <button type="button" key={topic} aria-pressed={topics.includes(topic)}
        onClick={() => onChange((topics.includes(topic) ? topics.filter(item => item !== topic) : [...topics, topic]).join(', '))}>
        {topic}
      </button>)}
    </div>
    <label>Topics separated by commas <input value={value} onChange={event => onChange(event.target.value)} /></label>
  </fieldset>;
}

export function AdminNewsletterSection({ token }) {
  const [kind, setKind] = useState('blog');
  const [entries, setEntries] = useState([]);
  const [entry, setEntry] = useState(null);
  const [draft, setDraft] = useState(null);
  const [topicText, setTopicText] = useState('');
  const [preview, setPreview] = useState(false);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [listVersion, setListVersion] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dirty = draft && (JSON.stringify(draft) !== JSON.stringify(entry?.draft || initialDraft) ||
    topicText !== (entry?.draft?.topics || []).join(', '));

  useEffect(() => {
    let current = true;
    setLoadingList(true);
    adminGet(`${apiPath}?kind=${kind}`, token).then(result => {
      if (current) setEntries(result.entries);
    }).catch(err => {
      if (current) setError(err.message);
    }).finally(() => {
      if (current) setLoadingList(false);
    });
    return () => { current = false; };
  }, [kind, token, listVersion]);

  useEffect(() => {
    if (!dirty) return undefined;
    const protect = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  function useEntry(next) {
    setEntry(next);
    setDraft(next?.draft || null);
    setTopicText((next?.draft?.topics || []).join(', '));
    setPreview(false);
  }

  function leaveDraft() {
    return !dirty || window.confirm('Discard the unsaved changes to this entry?');
  }

  function changeKind(next) {
    if (kind === next || !leaveDraft()) return;
    useEntry(null);
    setEntries([]);
    setFilter('');
    setError('');
    setNotice('');
    setKind(next);
  }

  function newPost() {
    if (!leaveDraft()) return;
    useEntry({ id: null, kind: 'blog', draft: initialDraft });
    setError('');
    setNotice('');
  }

  async function openEntry(id) {
    if (!leaveDraft()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await adminGet(`${apiPath}/${id}`, token);
      useEntry(result.entry);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function update(field, value) {
    setDraft(current => ({ ...current, [field]: value }));
    setNotice('');
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const payload = {
        revision: entry.revision, content: { ...draft, topics: topicText.split(',').map(topic => topic.trim()).filter(Boolean) }
      };
      const result = entry.id ? await adminPut(`${apiPath}/${entry.id}`, token, payload) : await adminPost(apiPath, token, payload);
      useEntry(result.entry);
      setListVersion(value => value + 1);
      setNotice(kind === 'issue' ? 'Archive changes saved.' : 'Draft saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function setPublished(publish) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await adminPost(`${apiPath}/${entry.id}/publication`, token, { revision: entry.revision, publish });
      useEntry(result.entry);
      setListVersion(value => value + 1);
      setNotice(publish ? 'Published.' : kind === 'issue' ? 'Issue hidden.' : 'Post unpublished.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const publicLink = (type, slug) => ['127.0.0.1', 'localhost', '[::1]', 'newsletter.deckfamilyfarm.com'].includes(window.location.hostname)
    ? newsletterUrl(type, slug)
    : `https://newsletter.deckfamilyfarm.com${newsletterUrl(type, slug, { hostname: 'newsletter.deckfamilyfarm.com' })}`;

  const visibleEntries = entries.filter(item => item.title.toLowerCase().includes(filter.toLowerCase()));
  return <section className="admin-newsletter" aria-label="Blog and Newsletter">
    <div className="admin-newsletter-nav" aria-label="Content sections">
      <button type="button" aria-pressed={kind === 'blog'} disabled={busy} onClick={() => changeKind('blog')}>Blog Entries</button>
      <button type="button" aria-pressed={kind === 'issue'} disabled={busy} onClick={() => changeKind('issue')}>Newsletter Archive</button>
      <a href={publicLink(kind)}>View public {kind === 'blog' ? 'blog' : 'archive'} ↗</a>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!draft ? <>
      <div className="admin-newsletter-actions">
        {kind === 'blog' && <button type="button" onClick={newPost} disabled={busy}>New post</button>}
        <label>Find {kind === 'blog' ? 'posts' : 'issues'} <input type="search" value={filter}
          onChange={event => setFilter(event.target.value)} /></label>
      </div>
      {kind === 'issue' && <p>Issues appear after a verified send to Full Farm Confirmed Subscribers.</p>}
      {loadingList ? <p role="status">Loading {kind === 'blog' ? 'posts' : 'issues'}…</p> : visibleEntries.length ?
        <ul className="admin-newsletter-list">
          {visibleEntries.map(item => <li key={item.id}>
            <button type="button" disabled={busy} onClick={() => openEntry(item.id)}>
              <strong>{item.title}</strong>
              <time dateTime={item.date || item.sourceDate || undefined}>{newsletterDate(item.date || item.sourceDate)}</time>
              <span>{item.status}</span>
            </button>
          </li>)}
        </ul> : <p>{filter ? 'No matching entries.' : 'No entries yet.'}</p>}
    </> : <>
      <div className="admin-newsletter-actions">
        <button type="button" disabled={busy} onClick={() => { if (leaveDraft()) useEntry(null); }}>← Back to {kind === 'blog' ? 'posts' : 'archive'}</button>
        {entry.published && <a href={publicLink(kind, entry.slug)}>View published entry ↗</a>}
      </div>
      {preview ? <div className="admin-newsletter-preview">
        <button type="button" onClick={() => setPreview(false)}>Back to editor</button>
        <NewsletterArticle entry={entry.draft} kind={entry.kind} token={token} />
      </div> : <form onSubmit={save}>
        <div className="admin-newsletter-fields">
          <label>Title <input value={draft.title} onChange={event => update('title', event.target.value)} maxLength={220} required disabled={busy} /></label>
          <label>Summary <textarea value={draft.summary} onChange={event => update('summary', event.target.value)} maxLength={600} rows={3} disabled={busy} /></label>
          {kind === 'blog' && <>
            <label>Author <input value={draft.author} onChange={event => update('author', event.target.value)} maxLength={150} disabled={busy} /></label>
            <TopicFields value={topicText} onChange={setTopicText} disabled={busy} />
            <CoverImageField token={token} draft={draft} update={update} disabled={busy} onError={setError} />
            <RichNewsletterEditor key={`${entry.id}-${entry.revision}`} token={token} html={draft.html}
              disabled={busy} onChange={html => update('html', html)} onError={setError} />
          </>}
        </div>
        <div className="admin-newsletter-actions">
          <button type="submit" disabled={busy || (!dirty && Boolean(entry.id))}>{kind === 'issue' ? 'Save archive changes' : 'Save draft'}</button>
          <button type="button" disabled={busy || dirty || !entry.id} onClick={() => setPreview(true)}>Preview saved entry</button>
          <button type="button" disabled={busy || dirty || !entry.id} onClick={() => setPublished(true)}>
            {kind === 'issue' && !entry.published ? 'Show issue' : 'Publish'}
          </button>
          {entry.published && <button type="button" disabled={busy} onClick={() => setPublished(false)}>
            {kind === 'issue' ? 'Hide issue' : 'Unpublish'}
          </button>}
        </div>
      </form>}
    </>}
  </section>;
}
