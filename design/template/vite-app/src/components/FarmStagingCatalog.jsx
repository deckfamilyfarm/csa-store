import React, { useEffect, useState } from "react";
import { DeckPageHeader } from "./DeckPageHeader.jsx";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export default function FarmStagingCatalog() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load(name) {
      const response = await fetch("/api/staging/" + name, { signal: controller.signal });
      if (!response.ok) throw new Error("Sample data is unavailable.");
      return response.json();
    }
    Promise.all([load("catalog"), load("orders")]).then(setData).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  return <div className="subscribe-page farm-copy">
    <DeckPageHeader />
    <main className="container section">
      <h1>Sample catalog</h1>
      <p>Products, stock, customers and orders shown here are synthetic. Checkout is disabled.</p>
      {!data && !failed && <p role="status">Loading sample data…</p>}
      {failed && <p role="alert">Sample data is unavailable.</p>}
      {data && <>
        <ul>{data[0].map(item => <li key={item.sku}>
          <strong>{item.name}</strong> · {usd.format(item.priceCents / 100)} · {item.stock} in stock
        </li>)}</ul>
        <h2>Sample orders</h2>
        <ul>{data[1].map(order => <li key={order.reference}>
          <strong>{order.reference}</strong> · {order.customer} · {order.quantity} items · {order.status}
        </li>)}</ul>
      </>}
    </main>
  </div>;
}
