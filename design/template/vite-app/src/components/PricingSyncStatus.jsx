import React from "react";
import { squareSyncAttempted } from './pricingWarningDetails.js';

export function PricingSyncStatus({ row, onLocalLineSync, onReview }) {
  const channels = row.sync?.channels || [{ platform: "localline", label: "LL", state: "attention", reason: "Waiting for channel comparison" },
    ...(row.input?.squareEnabled ? [{ platform: "square", label: "Sq", state: "attention", reason: "Waiting for channel comparison" }] : [])];
  return <div className="pricing-sync-status">
    {channels.map(channel => {
      const isSquare = channel.platform === 'square';
      const matched = channel.state === 'matched';
      const action = isSquare ? 'Review Square sync' : 'Sync Local Line';
      const status = matched ? (row.sync?.basis === 'imported' ? 'Matches imported prices. Live sync is unverified.' : 'Prices match the latest channel check.')
        : isSquare && !squareSyncAttempted(row) ? 'Awaiting first sync.' : channel.reason;
      return <button key={channel.platform} type="button" className={`pricing-sync-badge${matched ? ' is-matched' : ''}`}
        onClick={isSquare ? onReview : onLocalLineSync} title={`${action} · ${status}`} aria-label={`${action} for ${row.name}. ${status}`}>
        {isSquare ? channel.label : 'Sync LL'}{matched ? ' ✓' : ''}
      </button>;
    })}
  </div>;
}
