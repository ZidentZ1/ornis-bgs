import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Check,
  Copy,
  Megaphone,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CarrierClaim,
  CarrierPromotion,
  CarrierSearchItem,
  StationMarketItem,
} from '../types';
import { formatNumber, formatRelativeTime, formatUtcTime } from '../lib/format';

interface CarrierPromoSectionProps {
  user: AuthUser | null;
  claims: CarrierClaim[];
  onRequireAuth: (mode?: 'login' | 'signup') => void;
  onRefreshClaims: () => void;
  onInspectSystem: (address: string) => void;
}

export function CarrierPromoSection({
  user,
  claims,
  onRequireAuth,
  onRefreshClaims,
  onInspectSystem,
}: CarrierPromoSectionProps) {
  const [promotions, setPromotions] = useState<CarrierPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedPromoId, setCopiedPromoId] = useState<number | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);

  // Composer state
  const [carrierQuery, setCarrierQuery] = useState('');
  const [carrierResults, setCarrierResults] = useState<CarrierSearchItem[]>([]);
  const [selectedCarrier, setSelectedCarrier] = useState<CarrierSearchItem | null>(null);
  const [carrierMarket, setCarrierMarket] = useState<StationMarketItem[]>([]);
  const [marketLoading, setMarketLoading] = useState(false);
  const [selectedCommodityId, setSelectedCommodityId] = useState<string>('');
  const [orderType, setOrderType] = useState<'loading' | 'unloading'>('loading');
  const [note, setNote] = useState('');
  const [hours, setHours] = useState('24');
  const [submitting, setSubmitting] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const [activeClaim, setActiveClaim] = useState<CarrierClaim | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'err' | 'ok'; text: string } | null>(null);

  async function loadPromotions(manual = false) {
    if (manual) setRefreshing(true);
    try {
      const res = await fetch('/api/promotions');
      if (res.ok) {
        const json = (await res.json()) as { data: CarrierPromotion[] };
        setPromotions(json.data);
      }
    } catch {
      // Keep the last successful board snapshot visible.
    } finally {
      setLoading(false);
      if (manual) setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadPromotions();
  }, []);

  useEffect(() => {
    if (!composerOpen) return;
    const id = window.setTimeout(() => {
      fetch(`/api/carriers/search?q=${encodeURIComponent(carrierQuery.trim())}&limit=12`)
        .then((res) =>
          res.ok ? (res.json() as Promise<{ data: CarrierSearchItem[] }>) : { data: [] }
        )
        .then((json) => setCarrierResults(json.data))
        .catch(() => {});
    }, 220);
    return () => window.clearTimeout(id);
  }, [composerOpen, carrierQuery]);

  async function loadCarrierMarket(marketId: string, resetSelection = false) {
    setMarketLoading(true);
    try {
      const res = await fetch(`/api/stations/${marketId}/market`);
      if (!res.ok) throw new Error('Could not load the latest Ornis market snapshot.');
      const json = (await res.json()) as { commodities: StationMarketItem[] };
      const items = json.commodities ?? [];
      setCarrierMarket(items);
      setSelectedCommodityId((current) => {
        if (!resetSelection && current && items.some((item) => String(item.commodity_id) === current)) {
          return current;
        }
        return items[0] ? String(items[0].commodity_id) : '';
      });
    } catch (err) {
      setCarrierMarket([]);
      setSelectedCommodityId('');
      setFeedback({ tone: 'err', text: (err as Error).message });
    } finally {
      setMarketLoading(false);
    }
  }

  async function selectCarrier(carrier: CarrierSearchItem) {
    setSelectedCarrier(carrier);
    setSelectedCommodityId('');
    setFeedback(null);
    const existingClaim = claims.find((c) => c.market_id === carrier.market_id) ?? null;
    setActiveClaim(existingClaim);
    await loadCarrierMarket(carrier.market_id, true);
  }

  async function refreshSelectedCarrierMarket() {
    if (!selectedCarrier) return;
    await loadCarrierMarket(selectedCarrier.market_id);
  }

  async function startOwnershipChallenge() {
    if (!selectedCarrier) return;
    setClaimBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/carriers/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ market_id: selectedCarrier.market_id }),
      });
      const json = (await res.json()) as { claim?: CarrierClaim; error?: string };
      if (!res.ok || !json.claim) {
        setFeedback({ tone: 'err', text: json.error || 'Could not start verification.' });
        return;
      }
      setActiveClaim(json.claim);
      onRefreshClaims();
    } finally {
      setClaimBusy(false);
    }
  }

  async function checkOwnershipChallenge() {
    if (!selectedCarrier) return;
    setClaimBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/carriers/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ market_id: selectedCarrier.market_id }),
      });
      const json = (await res.json()) as { verified?: boolean; error?: string };
      if (!res.ok || !json.verified) {
        setFeedback({ tone: 'err', text: json.error || 'Verification not detected yet.' });
        return;
      }
      setActiveClaim((prev) => (prev ? { ...prev, status: 'verified' } : prev));
      setFeedback({ tone: 'ok', text: `Ownership verified for ${selectedCarrier.name}!` });
      onRefreshClaims();
      void loadPromotions();
    } finally {
      setClaimBusy(false);
    }
  }

  async function publishPromotion(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCarrier || !selectedCommodityId) {
      setFeedback({ tone: 'err', text: 'Select a Fleet Carrier and a live EDDN commodity.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/promotions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          market_id: selectedCarrier.market_id,
          commodity_id: Number(selectedCommodityId),
          order_type: orderType,
          note,
          hours: Number(hours) || 24,
        }),
      });
      const json = (await res.json()) as { id?: number; error?: string };
      if (!res.ok) {
        setFeedback({ tone: 'err', text: json.error || 'Failed to publish promotion.' });
        return;
      }
      setNote('');
      setComposerOpen(false);
      setSelectedCarrier(null);
      await loadPromotions();
    } finally {
      setSubmitting(false);
    }
  }

  async function deletePromotion(id: number) {
    const res = await fetch(`/api/promotions/${id}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    if (res.ok) {
      setPromotions((prev) => prev.filter((p) => p.id !== id));
    }
  }

  async function copyPromotionForDiscord(p: CarrierPromotion) {
    const isLoadingOrder = p.order_type === 'loading';
    const price = isLoadingOrder ? p.sell_price : p.buy_price;
    const quantity = isLoadingOrder ? p.demand : p.stock;
    const message = [
      `🚚 ${p.carrier_name} · ${p.system_name}`,
      `${isLoadingOrder ? 'BUYING' : 'SELLING'} ${p.commodity_name}`,
      price > 0 ? `Price: ${formatNumber(price)} Cr/t` : 'Price: Check live market',
      quantity > 0 ? `Quantity: ${formatNumber(quantity)}t` : '',
      p.note ? `Note: ${p.note}` : '',
      `Ornis board: ${window.location.origin}`,
      `Listing expires: ${formatRelativeTime(p.expires_at)}`,
    ]
      .filter(Boolean)
      .join('\\n');

    try {
      await navigator.clipboard.writeText(message);
      setCopiedPromoId(p.id);
      window.setTimeout(() => {
        setCopiedPromoId((current) => (current === p.id ? null : current));
      }, 1600);
    } catch {
      setFeedback({ tone: 'err', text: 'Clipboard access failed. Copy the order details manually.' });
    }
  }

  return (
    <section className="promo-section" aria-label="Promoted Fleet Carrier Orders">
      <div className="promo-section-head">
        <div>
          <h2 className="promo-section-title">
            <Megaphone size={17} strokeWidth={1.75} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>Promoted Fleet Carrier Orders</span>
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
            Public Ornis board for Fleet Carrier loading and unloading orders. Publishing here creates a card on this page, not a Discord post.
          </p>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={loading || refreshing}
            onClick={() => void loadPromotions(true)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{refreshing ? 'Refreshing...' : 'Refresh board'}</span>
          </button>
          {user ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setComposerOpen((prev) => !prev)}
            >
              {composerOpen ? (
                <>
                  <X size={14} aria-hidden="true" />
                  <span>Close</span>
                </>
              ) : (
                <>
                  <Plus size={14} aria-hidden="true" />
                  <span>Promote my carrier</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onRequireAuth('signup')}
            >
              <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Sign in to promote carrier</span>
            </button>
          )}
        </div>
      </div>

      {user && composerOpen ? (
        <form className="promo-composer" onSubmit={(e) => void publishPromotion(e)}>
          <div className="promo-composer-step">
            <label className="trade-field">
              <span>1. Find your Fleet Carrier (from EDDN)</span>
              <div className="input-wrap">
                <Search size={15} className="input-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="field"
                  placeholder="Search callsign (e.g. K4V-91B) or system..."
                  value={carrierQuery}
                  onChange={(e) => setCarrierQuery(e.target.value)}
                />
              </div>
            </label>

            {carrierResults.length > 0 && !selectedCarrier ? (
              <div className="promo-carrier-picks">
                {carrierResults.map((c) => (
                  <button
                    key={c.market_id}
                    type="button"
                    className="result-card"
                    onClick={() => void selectCarrier(c)}
                  >
                    <div className="list-item-top">
                      <span>{c.name}</span>
                      <span className="mono muted" style={{ fontSize: '0.74rem' }}>
                        {c.market_items} items
                      </span>
                    </div>
                    <div className="list-item-sub">
                      <span>{c.system_name}</span>
                      <span>{c.claim_status === 'verified' ? 'Verified' : 'EDDN'}</span>
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {selectedCarrier ? (
            <>
              <div className="promo-selected-bar">
                <div>
                  <strong>{selectedCarrier.name}</strong>{' '}
                  <span className="muted">in {selectedCarrier.system_name}</span>
                  {activeClaim?.status === 'verified' ? (
                    <span className="state-pill state-ok" style={{ marginInlineStart: '8px' }}>
                      <BadgeCheck size={12} aria-hidden="true" />
                      <span>Verified Owner</span>
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="link-btn"
                  style={{ fontSize: '0.8rem' }}
                  onClick={() => {
                    setSelectedCarrier(null);
                    setCarrierMarket([]);
                    setActiveClaim(null);
                  }}
                >
                  Change carrier
                </button>
              </div>

              {/* Optional EDDN Market Price Ownership Verification */}
              {activeClaim?.status !== 'verified' ? (
                <div className="promo-verify-box">
                  <div style={{ fontSize: '0.82rem' }}>
                    <strong>Verify ownership (optional, earns Verified badge):</strong>
                    {activeClaim ? (
                      <p className="muted" style={{ margin: '4px 0 0' }}>
                        Set a buy or sell order for <strong>1t of Biowaste</strong> at exactly{' '}
                        <strong className="mono">{formatNumber(activeClaim.challenge_price)} Cr</strong>{' '}
                        on <strong>{selectedCarrier.name}</strong>, open your carrier market with
                        EDMC/EDDiscovery running, then click Check EDDN.
                      </p>
                    ) : (
                      <p className="muted" style={{ margin: '4px 0 0' }}>
                        Prove you own {selectedCarrier.name} via a quick EDDN commodity price
                        micro-challenge so no one else can claim it.
                      </p>
                    )}
                  </div>
                  <div style={{ display: 'inline-flex', gap: '8px', flexShrink: 0 }}>
                    {!activeClaim ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={claimBusy}
                        onClick={() => void startOwnershipChallenge()}
                      >
                        Start verification
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={claimBusy}
                        onClick={() => void checkOwnershipChallenge()}
                      >
                        {claimBusy ? 'Checking...' : 'Check EDDN'}
                      </button>
                    )}
                  </div>
                </div>
              ) : null}

              <div className="trade-form-grid">
                <label className="trade-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span>2. Live EDDN Commodity</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                      disabled={marketLoading}
                      onClick={() => void refreshSelectedCarrierMarket()}
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>{marketLoading ? 'Refreshing...' : 'Refresh market'}</span>
                    </button>
                  </div>
                  {marketLoading ? (
                    <span className="muted">Loading carrier market...</span>
                  ) : (
                    <select
                      className="api-param-input"
                      value={selectedCommodityId}
                      onChange={(e) => setSelectedCommodityId(e.target.value)}
                      required
                    >
                      {carrierMarket.length === 0 ? (
                        <option value="">No active EDDN commodities</option>
                      ) : (
                        carrierMarket.map((m) => (
                          <option key={m.commodity_id} value={m.commodity_id}>
                            {m.name} (
                            {m.sell_price > 0
                              ? `Buying @ ${formatNumber(m.sell_price)} Cr`
                              : `Selling @ ${formatNumber(m.buy_price)} Cr`}
                            )
                          </option>
                        ))
                      )}
                    </select>
                  )}
                </label>

                <label className="trade-field">
                  <span>Order type</span>
                  <select
                    className="api-param-input"
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as 'loading' | 'unloading')}
                  >
                    <option value="loading">Loading (Carrier buying)</option>
                    <option value="unloading">Unloading (Carrier selling)</option>
                  </select>
                </label>

                <label className="trade-field">
                  <span>Duration</span>
                  <select
                    className="api-param-input"
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                  >
                    <option value="12">12 hours</option>
                    <option value="24">24 hours</option>
                    <option value="48">48 hours</option>
                    <option value="72">72 hours</option>
                  </select>
                </label>

                <label className="trade-field" style={{ gridColumn: '1 / -1' }}>
                  <span>Note for haulers (optional)</span>
                  <input
                    type="text"
                    className="api-param-input"
                    maxLength={240}
                    placeholder="e.g. Parked 4 Ls from station — 15k/t profit, large pads open to all!"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </div>

              {feedback ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: '0.84rem',
                    color: feedback.tone === 'ok' ? 'var(--ok)' : 'var(--err)',
                  }}
                >
                  {feedback.text}
                </p>
              ) : null}

              <p className="muted" style={{ margin: 0, fontSize: '0.78rem' }}>
                This creates a temporary public card on the Ornis board above. It does not change the in-game order or send anything to Discord.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={submitting || carrierMarket.length === 0}
                >
                  {submitting ? 'Publishing...' : 'Publish to Ornis Board'}
                </button>
              </div>
            </>
          ) : null}
        </form>
      ) : null}

      {loading ? (
        <p className="muted" style={{ fontSize: '0.84rem', margin: '8px 0 0' }}>
          Loading promoted carrier orders...
        </p>
      ) : promotions.length === 0 ? (
        <div className="promo-empty">
          <Package size={20} strokeWidth={1.5} className="muted" aria-hidden="true" />
          <span className="muted" style={{ fontSize: '0.86rem' }}>
            No Fleet Carrier promotions active yet. Sign in to advertise your live EDDN buy/sell
            orders here.
          </span>
        </div>
      ) : (
        <div className="promo-grid">
          {promotions.map((p) => {
            const isLoadingOrder = p.order_type === 'loading';
            const price = isLoadingOrder ? p.sell_price : p.buy_price;
            const qty = isLoadingOrder ? p.demand : p.stock;
            return (
              <div key={p.id} className="promo-card">
                <div className="promo-card-top">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span
                      className={
                        isLoadingOrder ? 'state-pill state-ok' : 'state-pill state-warn'
                      }
                    >
                      {isLoadingOrder ? 'Loading' : 'Unloading'}
                    </span>
                    <strong>{p.commodity_name}</strong>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                      title="Copy a Discord-ready message"
                      onClick={() => void copyPromotionForDiscord(p)}
                    >
                      {copiedPromoId === p.id ? (
                        <Check size={12} aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                      <span>{copiedPromoId === p.id ? 'Copied' : 'Copy for Discord'}</span>
                    </button>
                    {user && user.id === p.user_id ? (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ inlineSize: '26px', blockSize: '26px' }}
                        title="Remove promotion"
                        aria-label="Remove promotion"
                        onClick={() => void deletePromotion(p.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="promo-card-price mono">
                  <span>{price > 0 ? `${formatNumber(price)} Cr/t` : 'Check market'}</span>
                  <span className="muted" style={{ fontSize: '0.78rem' }}>
                    {qty > 0
                      ? `${formatNumber(qty)}t ${isLoadingOrder ? 'demand' : 'stock'}`
                      : 'Live EDDN'}
                  </span>
                </div>

                <div className="promo-card-carrier">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <strong>{p.carrier_name}</strong>
                    {p.owner_verified ? (
                      <span
                        className="state-pill state-ok"
                        title="Verified Fleet Carrier Owner via EDDN"
                      >
                        <BadgeCheck size={11} aria-hidden="true" />
                        <span>Verified</span>
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className="link-btn"
                    style={{ fontSize: '0.82rem' }}
                    onClick={() => onInspectSystem(p.system_address)}
                  >
                    {p.system_name}
                  </button>
                </div>

                {p.note ? <p className="promo-card-note">{p.note}</p> : null}

                <div className="promo-card-foot muted">
                  <span>by {p.username}</span>
                  <span className="mono" title={formatUtcTime(p.market_updated_at ?? p.created_at)}>
                    {formatRelativeTime(p.market_updated_at ?? p.created_at)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
