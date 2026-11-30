import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, Pause, Play } from 'lucide-react';

import { PLACES } from '@/data/shipment';
import { VIEWS, pathForView, type ViewId } from '@/lib/routes';
import LandingScene, { ROUTE_KM, travelAt, type Journey } from './LandingScene';
import './landing.css';

/*
  The landing page. One shipment travels its corridor as the page scrolls: each chapter
  below is a stop on the route, with the handoff and the payout that belong to it.
  Every figure here is the app's own seeded sample data.
*/

interface Chapter {
  id: string;
  title: string;
  body: string;
  who: string;
  amount: string;
  trigger: string;
}

const CHAPTERS: (Chapter & { travel: number; distance: number })[] = [
  {
    id: 'gate-in',
    title: 'The truck reaches JNPT.',
    body: 'The transporter uploads a gate-in photo from the driver phone. Arrival is confirmed and the baton moves to the customs broker.',
    who: 'Transporter',
    amount: '₹18,500',
    trigger: 'Released on gate-in',
    travel: travelAt(PLACES.jnpt.at),
    distance: 2.9,
  },
  {
    id: 'clearance',
    title: 'Customs clears the box.',
    body: 'The customs broker files for the Let Export Order. A weight that disagrees between invoice and packing list blocks this step until it is fixed.',
    who: 'Customs Broker',
    amount: '₹14,200',
    trigger: 'Released on LEO',
    // Still at the port: clearance happens before the box sails.
    travel: travelAt(PLACES.jnpt.at),
    distance: 2.55,
  },
  {
    id: 'on-board',
    title: 'It sails for Suez.',
    body: 'The freight forwarder is paid once the cargo is shipped on board. If the Red Sea turns risky, you can compare other routes on cost, days and carbon.',
    who: 'Freight Forwarder',
    amount: '$2,140',
    trigger: 'Released on shipped-on-board',
    travel: travelAt(PLACES.babElMandeb.at),
    distance: 3.25,
  },
  {
    id: 'surrender',
    title: 'Rotterdam, then Duisburg.',
    body: 'The electronic bill of lading carries a verifiable SHA-256 chain of custody. Surrendering it unlocks the exporter’s letter of credit.',
    who: 'Exporter',
    amount: '$186,420',
    trigger: 'Letter of credit on e-BL',
    travel: 1,
    distance: 3,
  },
];

const BLURBS: Record<ViewId, string> = {
  tower: 'The live globe, role views, timeline and disruption simulator.',
  shipments: 'Fleet status, corridor progress and new bookings.',
  documents: 'Three trade documents compared field by field.',
  partners: 'Forwarder bids re-ranked by cost, speed or carbon.',
  comms: 'Shipment threads with escalation to whoever holds the baton.',
  financials: 'Escrow, demurrage exposure and the ledger.',
  integrations: 'Emissions per leg and the logistics API connections.',
};

/* One pose per section, in page order: hero, the chapters, workspaces, closing. */
const POSES: Journey[] = [
  { travel: 0, distance: 4.3, aside: 1 },
  ...CHAPTERS.map((c) => ({ travel: c.travel, distance: c.distance, aside: 1 })),
  { travel: 1, distance: 5.4, aside: 1 },
  { travel: 0.56, distance: 4.6, aside: 0 },
];

const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A graphics failure leaves the page readable on its own dark ground. */
class SceneGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function Landing() {
  const scroller = useRef<HTMLDivElement>(null);
  const journey = useRef<Journey>({ ...POSES[0] });
  const odometer = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [animate, setAnimate] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const sync = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const sections = Array.from(el.querySelectorAll<HTMLElement>('[data-pose]'));
    const y = el.scrollTop;
    let i = 0;
    while (i < sections.length - 1 && y >= sections[i + 1].offsetTop) i++;
    const a = sections[i];
    const b = sections[i + 1];
    const t = b ? smooth(Math.min(1, Math.max(0, (y - a.offsetTop) / Math.max(1, b.offsetTop - a.offsetTop)))) : 0;
    const from = POSES[i];
    const to = POSES[i + 1] ?? from;
    journey.current.travel = mix(from.travel, to.travel, t);
    journey.current.distance = mix(from.distance, to.distance, t);
    journey.current.aside = mix(from.aside, to.aside, t);

    if (odometer.current) odometer.current.textContent = Math.round(journey.current.travel * ROUTE_KM).toLocaleString('en-IN');
    if (bar.current) bar.current.style.transform = `scaleX(${y / Math.max(1, el.scrollHeight - el.clientHeight)})`;
  }, []);

  useEffect(() => {
    document.title = 'One Shipment · One Digital Platform';
    scroller.current?.focus({ preventScroll: true });
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [sync]);

  const tower = pathForView('tower');
  const scene = useMemo(() => <LandingScene journey={journey} animate={animate} />, [animate]);

  return (
    <div className="lp" data-motion={animate ? 'on' : 'off'}>
      <div className="lp-stage" aria-hidden>
        <SceneGuard>{scene}</SceneGuard>
      </div>
      <div className="lp-shade" aria-hidden />

      <header className="lp-nav">
        <span className="lp-brand">One Shipment</span>
        <div className="lp-nav-actions">
          <button type="button" className="lp-ghost" aria-pressed={!animate} onClick={() => setAnimate((v) => !v)}>
            {animate ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
            <span>{animate ? 'Pause motion' : 'Play motion'}</span>
          </button>
          <a className="lp-button lp-button-small" href={tower}>
            Open the app
          </a>
        </div>
        <div className="lp-progress" ref={bar} aria-hidden />
      </header>

      <div className="lp-scroll" ref={scroller} onScroll={sync} tabIndex={-1}>
        <section className="lp-section lp-hero" data-pose>
          <div className="lp-copy">
            <h1>
              One shipment.
              <br />
              Four parties.
              <br />
              One live record.
            </h1>
            <p>
              Exporter, freight forwarder, customs broker and transporter work around the same export shipment, from Chakan near Pune to Duisburg.
            </p>
            <div className="lp-cta">
              <a className="lp-button" href={tower}>
                Open the Control Tower <ArrowRight size={17} aria-hidden />
              </a>
              <span className="lp-hint">Scroll to follow the box</span>
            </div>
          </div>
        </section>

        {CHAPTERS.map((c) => (
          <section key={c.id} className="lp-section" data-pose aria-labelledby={c.id}>
            <div className="lp-copy">
              <h2 id={c.id}>{c.title}</h2>
              <p>{c.body}</p>
              <dl className="lp-payout">
                <dt>
                  {c.trigger}
                  <span>{c.who}</span>
                </dt>
                <dd>{c.amount}</dd>
              </dl>
            </div>
          </section>
        ))}

        <section className="lp-section" data-pose aria-labelledby="workspaces">
          <div className="lp-copy lp-copy-wide">
            <h2 id="workspaces">Seven workspaces. One shared state.</h2>
            <p>Act in one and the others update straight away.</p>
            <ul className="lp-list">
              {VIEWS.map((v) => (
                <li key={v.id}>
                  <a href={pathForView(v.id)}>
                    <strong>{v.label}</strong>
                    <span>{BLURBS[v.id]}</span>
                    <ArrowUpRight size={18} aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-section lp-end" data-pose aria-labelledby="start">
          <div className="lp-copy">
            <h2 id="start">Take the baton.</h2>
            <p>Pick a role, clear the mismatch and watch the payments move. This is a prototype running on sample data in your browser.</p>
            <div className="lp-cta">
              <a className="lp-button" href={tower}>
                Open the Control Tower <ArrowRight size={17} aria-hidden />
              </a>
            </div>
          </div>
        </section>
      </div>

      <p className="lp-odometer" aria-hidden>
        <span ref={odometer}>0</span> km along the corridor
      </p>
    </div>
  );
}
