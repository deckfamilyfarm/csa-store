import React, { useEffect, useRef, useState } from "react";
import { adminPost } from "../adminApi.js";

const dollars = cents => cents == null ? "—" : `$${(Number(cents) / 100).toFixed(2)}`;
const localDateTime = date => {
  const copy = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return copy.toISOString().slice(0, 16);
};

export function EnterprisePromotionEditor({ token, product, packages, squareEnabled, pendingSaleId, onSaved, onDirtyChange, onBusyChange }) {
  const [packageIds, setPackageIds] = useState([]);
  const [name, setName] = useState("");
  const [discountPercent, setDiscountPercent] = useState("20");
  const [vendorSaleCosts, setVendorSaleCosts] = useState({});
  const [replacePendingSale, setReplacePendingSale] = useState(false);
  const [startAt, setStartAt] = useState(localDateTime(new Date(Date.now() + 3600000)));
  const [endAt, setEndAt] = useState(localDateTime(new Date(Date.now() + 25 * 3600000)));
  const [untilTurnedOff, setUntilTurnedOff] = useState(true);
  const [squareIncluded, setSquareIncluded] = useState(Boolean(squareEnabled));
  const [localLineIncluded, setLocalLineIncluded] = useState(true);
  const [squareLocationIds, setSquareLocationIds] = useState("");
  const [preview, setPreview] = useState(null);
  const [previewSignature, setPreviewSignature] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const enteredCosts = packageIds.filter(id => vendorSaleCosts[id]).map(id => [id, vendorSaleCosts[id]]);
  const replacementId = replacePendingSale && enteredCosts.length ? pendingSaleId : null;
  const terms = [packageIds, name, discountPercent, enteredCosts, startAt, untilTurnedOff ? null : endAt, squareIncluded, localLineIncluded, squareLocationIds];
  const signature = JSON.stringify([terms, replacementId]);
  const costChannelConflict = enteredCosts.length > 0 && !localLineIncluded;
  const baseline = useRef(signature);
  useEffect(() => { onDirtyChange?.(signature !== baseline.current); }, [signature, onDirtyChange]);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  const input = () => ({
    name, discountBp: Math.round(Number(discountPercent) * 100), packageIds,
    vendorSaleCosts: Object.fromEntries(enteredCosts.map(([id, cost]) => [id, Math.round(Number(cost) * 100)])),
    ...(replacementId ? { replacePendingSaleId: replacementId } : {}),
    startAt: new Date(startAt).toISOString(), endAt: untilTurnedOff ? null : new Date(endAt).toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    channels: [localLineIncluded ? "localline" : null, squareIncluded ? "square" : null].filter(Boolean),
    squareLocationIds: squareIncluded ? squareLocationIds.split(",").map(value => value.trim()).filter(Boolean) : []
  });
  async function submit(save) {
    setBusy(true);
    try {
      if (enteredCosts.some(([, cost]) => !/^\d+(?:\.\d{1,2})?$/.test(cost))) throw new Error('Enter sale Cost in dollars and cents.');
      const value = await adminPost(save ? "enterprise-promotions" : "enterprise-promotions/preview", token, { input: input() });
      setPreview(value);
      const savedSignature = save ? JSON.stringify([terms, null]) : signature;
      setPreviewSignature(savedSignature);
      setMessage(save ? `Sale proposal ${value.id} saved for separate approval.` : "Sale preview is ready.");
      if (save) { baseline.current = savedSignature; setReplacePendingSale(false); onDirtyChange?.(false); onSaved?.(); }
    } catch (error) { setPreview(null); setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <details className="card" style={{ marginTop: 16 }}>
    <summary>Plan a sale for {product.name}</summary>
    <p className="small">Sales use approved regular prices. Square’s normal catalog prices stay intact.</p>
    <div className="admin-grid">
      <label>Sale name<input className="input" value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Discount %<input className="input" type="number" min="0.01" max="99.99" step="0.01" value={discountPercent} onChange={event => setDiscountPercent(event.target.value)} /></label>
      <label>Start<input className="input" type="datetime-local" value={startAt} onChange={event => setStartAt(event.target.value)} /></label>
      <label><input type="checkbox" checked={untilTurnedOff} onChange={event => setUntilTurnedOff(event.target.checked)} /> Until I turn it off</label>
      {!untilTurnedOff && <label>End<input className="input" type="datetime-local" value={endAt} onChange={event => setEndAt(event.target.value)} /></label>}
    </div>
    <fieldset><legend>Packages</legend>{packages.map(pkg => <label key={pkg.packageId} style={{ marginRight: 16 }}><input type="checkbox" checked={packageIds.includes(Number(pkg.packageId))} onChange={event => setPackageIds(previous => event.target.checked ? [...previous, Number(pkg.packageId)] : previous.filter(id => id !== Number(pkg.packageId)))} /> {pkg.name}</label>)}</fieldset>
    {squareEnabled && <label><input type="checkbox" checked={localLineIncluded} onChange={event => setLocalLineIncluded(event.target.checked)} /> Include Local Line sale</label>}
    {squareEnabled && <label><input type="checkbox" checked={squareIncluded} onChange={event => setSquareIncluded(event.target.checked)} /> Include Square automatic discount</label>}
    {squareIncluded && <label>Square location IDs<input className="input" placeholder="Comma-separated Square location IDs" value={squareLocationIds} onChange={event => setSquareLocationIds(event.target.value)} /></label>}
    {packageIds.length > 0 && (localLineIncluded || enteredCosts.length > 0) && <fieldset>
      <legend>Vendor Cost during the Local Line sale</legend>
      <p className="small">Enter an agreed cost per package from {product.vendorName || 'the vendor'}. Leave it blank to use the regular cost. The regular cost returns when the sale ends.</p>
      {packages.filter(pkg => packageIds.includes(Number(pkg.packageId))).map(pkg => <label key={pkg.packageId}>
        Sale Cost for {pkg.name}<input className="input" type="number" min="0.01" step="0.01" placeholder="Regular cost"
          value={vendorSaleCosts[pkg.packageId] || ''} onChange={event => setVendorSaleCosts(previous => ({ ...previous, [pkg.packageId]: event.target.value }))} />
      </label>)}
      {pendingSaleId && enteredCosts.length > 0 && <label><input type="checkbox" checked={replacePendingSale} onChange={event => setReplacePendingSale(event.target.checked)} /> Replace the pending sale with this proposal</label>}
      {costChannelConflict && <p role="alert">Include Local Line or clear the sale Cost.</p>}
    </fieldset>}
    <div className="admin-actions"><button className="button alt" type="button" disabled={busy || costChannelConflict} onClick={() => submit(false)}>Preview sale</button><button className="button" type="button" disabled={busy || costChannelConflict || !preview || previewSignature !== signature || signature === baseline.current} onClick={() => submit(true)}>Save sale proposal</button></div>
    {message && <p role="status">{message}</p>}
    {localLineIncluded && previewSignature === signature && preview?.output?.localLinePrices?.map(row => {
      const pkg = preview.output.packages.find(pkg => pkg.packageId === row.packageId);
      return <p className="small" key={row.packageId}>{pkg.packageName} · Local Line price {dollars(row.regularCents)} → {dollars(row.saleCents)}
        {pkg.vendorSaleCostCents != null && <> · {pkg.vendorName} Cost {dollars(pkg.vendorCostCents)} → {dollars(pkg.vendorSaleCostCents)} · CSA gross margin {dollars(row.saleCents - pkg.vendorSaleCostCents)} per package before fees</>}.</p>;
    })}
  </details>;
}
