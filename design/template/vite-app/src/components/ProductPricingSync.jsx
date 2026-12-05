import React, { useEffect, useRef, useState } from "react";
import { adminGet, adminPost } from "../adminApi.js";
import { canSyncPlatforms, publicationRunning, publicationMessage, syncProductChannels, samePlatforms, releasePlatforms, channelNames } from "./productPricingSyncFlow.js";
import { ProductSquareSetup } from './ProductSquareSetup.jsx';
import { squareSetupReady } from './productSquareSetupFlow.js';
import "./EnterpriseReviewSection.css";

export function ProductPricingSync({ productId, token, roles, dirty, onChanged, onRequestBusy, onLocalLineLink, fromPricingList = false, onOpenEditor, onOpenSyncHistory }) {
  const [data, setData] = useState(null), [error, setError] = useState("");
  const [request, setRequest] = useState(""), [release, setRelease] = useState(null);
  const [connectionError, setConnectionError] = useState(""), [lastContact, setLastContact] = useState(null);
  const [now, setNow] = useState(Date.now()), [loading, setLoading] = useState(true);
  const [job, setJob] = useState(null);
  const [squareSetup, setSquareSetup] = useState(null), [squareBusy, setSquareBusy] = useState(false);
  const [setupRefresh, setSetupRefresh] = useState(0);
  const [statusRefresh, setStatusRefresh] = useState(0);
  const [selectedPlatforms, setSelectedPlatforms] = useState(['localline']);
  const startFromList = useRef(fromPricingList);
  const mounted = useRef(false), callbacks = useRef({ onChanged, onRequestBusy, onLocalLineLink });
  callbacks.current = { onChanged, onRequestBusy, onLocalLineLink };
  function updateData(result) {
    setData(result);
    callbacks.current.onLocalLineLink?.(result.localLineProductId);
  }
  const storageKey = `product-localline-sync:${productId}`;
  const saveJob = value => {
    setJob(value);
    try { value ? localStorage.setItem(storageKey, JSON.stringify(value)) : localStorage.removeItem(storageKey); } catch { /* Server receipts remain available. */ }
  };
  const get = async path => { const result = await adminGet(path, token); if (mounted.current) setLastContact(Date.now()); return result; };
  const post = (path, body) => {
    if (!mounted.current) throw new Error("Reopen Sync to continue.");
    return adminPost(path, token, body);
  };
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    setLoading(true);
    setRelease(null);
    setError('');
    (async () => {
      try {
        const result = await get(`enterprise-pricing/products/${productId}/sync`);
        if (cancelled) return;
        updateData(result);
        let saved;
        try { saved = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { saved = null; }
        setJob(saved);
        if (result.blockingSync) return;
        const releaseId = result.activePricingReleaseId || saved?.releaseId || (!saved && (result.latestPricingReleaseId || result.latestLocalLineReleaseId));
        if (releaseId) {
          // Retain this receipt even if the progress connection fails. A retry
          // must recover the existing update before starting another one.
          if (!saved) saveJob({ releaseId, platforms:result.latestPricingReleasePlatforms?.length ? result.latestPricingReleasePlatforms : ['localline'] });
          const receipt = await get(`product-sync/releases/${releaseId}/progress`);
          if (!cancelled) { setRelease(receipt); setSelectedPlatforms(releasePlatforms(receipt));
            if (['completed', 'cancelled'].includes(receipt.status)) saveJob(null);
            else saveJob({...saved, releaseId, platforms:releasePlatforms(receipt)});
          }
        }
      } catch (e) { if (!cancelled) setError(e.message); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; mounted.current = false; callbacks.current.onRequestBusy?.(false); };
  }, [productId, token, statusRefresh]);
  const running = publicationRunning(release);
  useEffect(() => {
    if (!running) return;
    let cancelled = false, timer;
    const poll = async () => {
      try {
        const next = await get(`product-sync/releases/${release.id}/progress`);
        if (cancelled) return;
        setConnectionError("");
        if (!publicationRunning(next)) {
          const updated = await get(`enterprise-pricing/products/${productId}/sync`);
          if (cancelled) return;
          updateData(updated);
          if (next.status === 'completed') saveJob(null);
          callbacks.current.onChanged?.();
          setSetupRefresh(value => value + 1);
          setRelease(next);
          return;
        }
        setRelease(next);
      } catch (e) { if (!cancelled) setConnectionError(e.message); }
      if (!cancelled) timer = setTimeout(poll, 1500);
    };
    timer = setTimeout(poll, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [release?.id, running, productId, token]);
  useEffect(() => {
    if (!request && !running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [Boolean(request), running]);

  async function sync(platforms) {
    if (request || running || squareBusy || dirty || !canSyncPlatforms(roles, platforms)) return;
    if (platforms.includes('square') && !job && !squareSetupReady(squareSetup)) {
      setError('Finish the Square links and creation above before syncing Square.');
      return;
    }
    setSelectedPlatforms(platforms);
    setError(""); setConnectionError(""); setRequest("Connecting to the server…");
    callbacks.current.onRequestBusy?.(true);
    try {
      // Refresh local state before approving; the server freezes and revalidates it.
      const current = await get(`enterprise-pricing/products/${productId}/sync`);
      updateData(current);
      if (current.blockingSync) return;
      let next;
      if (release && ['failed','partial','held'].includes(release.status) && !samePlatforms(platforms,releasePlatforms(release)))
        throw new Error(`Resolve or retry the previous ${channelNames(releasePlatforms(release))} sync first.`);
      if (release && ['failed', 'partial', 'held'].includes(release.status)) {
        if (release.actions?.some(a => a.status === 'held')) {
          setRequest('Rechecking the issue against your saved prices…');
          const audit = await post(`product-sync/releases/${release.id}/review`, {});
          const reviewed = await get(`product-sync/audits/${audit.id}`);
          const retryPlatforms = reviewed.options.platforms;
          if (retryPlatforms.some(platform => !platforms.includes(platform))) throw new Error('The new review includes an unselected destination. Reopen Sync to review it.');
          const resumed = { auditId: audit.id, revisionId: current.revisionId, platforms:retryPlatforms };
          saveJob(resumed);
          next = await syncProductChannels({ platforms:retryPlatforms, productId, data: current, resume: resumed, get, post, saveJob, progress: setRequest });
        } else {
          setRequest(`Retrying the saved ${channelNames(platforms)} update…`);
          next = await post(`product-sync/releases/${release.id}/retry`, { background: true });
        }
      } else {
        const allowLocalLineCreation = !job && platforms.includes('localline') && current.localLineProductId === 0;
        if (allowLocalLineCreation && !window.confirm(`Create “${current.productName}” in Local Line using its saved details, regular prices and Full Farm visibility? If the listing already exists, link it in Product Sync first.`)) return;
        setRelease(null);
        next = await syncProductChannels({ platforms, productId, data: current, resume: job, get, post, saveJob, progress: setRequest, allowLocalLineCreation });
      }
      if (!mounted.current) return;
      setRelease(next);
      if (next.status === 'completed') {
        saveJob(null);
        callbacks.current.onChanged?.();
        const updated = await get(`enterprise-pricing/products/${productId}/sync`);
        if (mounted.current) updateData(updated);
      }
      setSetupRefresh(value => value + 1);
    } catch (e) {
      if (mounted.current) {
        if (e.syncConflict) setData(current => ({ ...current, blockingSync: e.syncConflict }));
        else setError(e.message);
        callbacks.current.onChanged?.();
      }
    }
    finally { if (mounted.current) { setRequest(""); callbacks.current.onRequestBusy?.(false); } }
  }
  useEffect(() => {
    if (!startFromList.current || loading) return;
    startFromList.current = false;
    if (data && !data.localOnly && !data.blockingSync && !error && !job && (!release || ['completed', 'cancelled'].includes(release.status))) {
      void sync(['localline']);
    }
  }, [loading, data, error, job, release, sync]);
  async function squareChanged() {
    const updated = await get(`enterprise-pricing/products/${productId}/sync`);
    if (mounted.current) { updateData(updated); setError(''); callbacks.current.onChanged?.(); }
  }
  const active = !!request || running || squareBusy;
  const showSquare = !fromPricingList && data?.input?.squareEnabled;
  const pendingOtherChannels = fromPricingList && !running && job?.platforms?.includes('square');
  const saleEndButton = showSquare && data.squareSaleEnd
    ? (data.squareSaleEnd.platforms.includes('localline') ? 'Sync Both' : 'Sync Square') : null;
  const conflict = data?.blockingSync;
  if (conflict && !loading) {
    const label = conflict.releaseId ? `Release #${conflict.releaseId}` : `Legacy batch #${conflict.batchId}`;
    return <div className="product-pricing-sync">
      <p role="status"><strong>{label} is {conflict.status}.</strong> Finish the existing release before syncing this product again.</p>
      <p className="small">{conflict.name}{conflict.message && ` · ${conflict.message}`}</p>
      <div className="admin-actions">
        {onOpenSyncHistory && <button type="button" className="button" onClick={() => onOpenSyncHistory(conflict)}>Open in Product Sync</button>}
        <button type="button" className="button alt" onClick={() => setStatusRefresh(value => value + 1)}>Refresh sync status</button>
      </div>
    </div>;
  }
  return <div className="product-pricing-sync">
    <div className="product-localline-setup">{!fromPricingList && <h4>Local Line</h4>}
      <p>{(saleEndButton && `${saleEndButton} will turn off the saved sale before updating prices.`) || data?.syncBlocker || (data?.localLineProductId === 0
        ? 'Create a Local Line listing using the saved product details, packages, regular prices and Full Farm visibility.'
        : 'Sync checks and publishes this product’s saved Local Line prices and sale.')}</p>
    </div>
    {showSquare && <ProductSquareSetup productId={productId} token={token} roles={roles} data={data} dirty={dirty}
      busy={!!request || running} refreshVersion={setupRefresh} onSetup={setSquareSetup}
      onBusy={value => { setSquareBusy(value); callbacks.current.onRequestBusy?.(value); }} onChanged={squareChanged} />}
    {!fromPricingList && data && !showSquare && <p>Square is disabled for this product. Enable Square in Pricing and save to set up its links here.</p>}
    {showSquare && <p className="small">Sync Square also updates the saved primary photo at every location where the item is available, including its primary Square Online image. Other Square photos are kept. Products without a saved photo keep their current icon.</p>}
    <div className="admin-actions product-sync-actions">
      {[
        {label:data?.localLineProductId === 0 ? 'Create in Local Line' : 'Sync Local Line',platforms:['localline']},
        ...(showSquare ? [{label:'Sync Square',platforms:['square']},{label:'Sync Both',platforms:['localline','square']}] : [])
      ].map(choice => <button key={choice.label} type="button" className="button" onClick={() => sync(choice.platforms)}
        disabled={loading || active || dirty || data?.localOnly || !data || !canSyncPlatforms(roles,choice.platforms)
          || Boolean(choice.platforms.includes('square') && !job && !squareSetupReady(squareSetup))
          || Boolean(job && !samePlatforms(job.platforms || ['localline'],choice.platforms))}>
        {(!!request || running) && samePlatforms(selectedPlatforms,choice.platforms) ? 'Syncing…' : job && samePlatforms(job.platforms || ['localline'],choice.platforms) ? `Resume ${channelNames(choice.platforms)} sync` : choice.label}
      </button>)}
      {data?.sale?.discountBp > 0 && <span>{data.sale.discountBp / 100}% Local Line sale</span>}
    </div>
    {pendingOtherChannels && <p>Open product Sync to resume the saved {channelNames(job.platforms)} update.{' '}
      <button type="button" className="button alt" onClick={onOpenEditor}>Open product Sync</button></p>}
    {loading && <p role="status">Loading sync status…</p>}
    {dirty && <p>Save your changes before syncing.</p>}
    {!canSyncPlatforms(roles,['localline']) && (!showSquare || !canSyncPlatforms(roles,['square'])) && <p>A Pricing Publisher with the selected channel’s Push permission can sync this product.</p>}
    {data?.localOnly && <p>Local test mode: remote updates are disabled.</p>}
    {(request || release) && <div className="product-connection-progress">
      <strong role="status" aria-live="polite">{request || publicationMessage(release)}</strong>
      {active && <progress aria-label="Synchronizing channel prices" />}
      {request ? <p>Keep this window open until we confirm the server has received your update.</p>
        : running ? <p>You can close this window. The server will finish the update. Reopen Sync to see the result.</p>
        : <p>You can close this window.{release?.finishedAt && ` Last sync: ${new Date(release.finishedAt).toLocaleString()}.`}</p>}
      {lastContact && active && <p className="small">Last server response {Math.max(0, Math.floor((now - lastContact) / 1000))} seconds ago.</p>}
      {release?.status === 'completed' && !request && <p className="small">This confirms the saved sync above. If you have edited prices or sales since then, sync again.</p>}
    </div>}
    {error && <p role="alert">Sync could not finish: {error}</p>}
    {connectionError && <p role="alert">Connection interrupted; retrying the status check. The update may still be running. {connectionError}</p>}
  </div>;
}
