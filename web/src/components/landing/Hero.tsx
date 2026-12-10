"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { repoUrl } from "@/lib/env";
import { Icon3D, type Icon3DName } from "./Icon3D";
import { useAgentSnapshot } from "./useAgentSnapshot";

const CreditScene = dynamic(() => import("./CreditScene"), {
  ssr: false,
  loading: () => <div className="scene-canvas" aria-hidden="true" />,
});

const NAV = [
  { href: "/credit", label: "Credit" },
  { href: "/activity", label: "Activity" },
  { href: "/setup", label: "Setup" },
  { href: "/docs", label: "Docs" },
];

/**
 * One loop of a real credit line, at the contract's numbers (BASE 2, growth 50% of principal repaid on
 * time, late cycle divides). A slot on the arc is 0.50 tUSD8.
 */
type Beat = { c: number; d: number; ms: number; icon: Icon3DName; fn: string; note: string; tone?: "good" | "bad" };
const BEATS: Beat[] = [
  { c: 4, d: 0, ms: 2300, icon: "key", fn: "openLine()", note: "ceiling 2.00" },
  { c: 4, d: 4, ms: 2700, icon: "package", fn: "draw(2.00)", note: "pool pays the supplier" },
  { c: 4, d: 0, ms: 1900, icon: "repeat", fn: "repay()", note: "on time", tone: "good" },
  { c: 6, d: 0, ms: 2300, icon: "seedling", fn: "ceiling ↑", note: "2.00 → 3.00", tone: "good" },
  { c: 6, d: 6, ms: 2700, icon: "package", fn: "draw(3.00)", note: "pool pays the supplier" },
  { c: 6, d: 0, ms: 1900, icon: "repeat", fn: "repay()", note: "on time", tone: "good" },
  { c: 9, d: 0, ms: 2500, icon: "seedling", fn: "ceiling ↑", note: "3.00 → 4.50", tone: "good" },
  { c: 9, d: 5, ms: 2700, icon: "package", fn: "draw(2.50)", note: "pool pays the supplier" },
  { c: 4, d: 0, ms: 3200, icon: "hourglass", fn: "repay() late", note: "ceiling ÷ 2", tone: "bad" },
];

const f2 = (n: number) => n.toFixed(2);

export function Mark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 14a7 7 0 0 1 14 0" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M3 14a7 7 0 0 1 12.2-4.7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function Hero() {
  const s = useAgentSnapshot();
  const [i, setI] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      setI(6);
      return;
    }
    let k = 0;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(() => {
        k = (k + 1) % BEATS.length;
        setI(k);
        next();
      }, BEATS[k]!.ms);
    };
    next();
    return () => clearTimeout(t);
  }, []);

  const b = BEATS[i]!;
  const ceiling = b.fn === "repay() late" ? 2.25 : b.c / 2;
  const available = Math.max(0, ceiling - b.d / 2);

  return (
    <section className="hero">
      <header className="hero-top">
        <Link href="/" className="brand" aria-label="Float home">
          <span className="brand-dot">
            <Mark size={16} />
          </span>
          float
        </Link>
        <nav className="pill-nav" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}>
              {n.label}
            </Link>
          ))}
        </nav>
        <Link href="/credit" className="btn-pill dark sm">
          Launch app
        </Link>
      </header>

      <div className="hero-stage">
        <div className="hero-copy">
          <p className="hero-eyebrow">
            <Icon3D name="robot" size={22} /> Credit lines for AI agents
          </p>
          <h1 className="h-display">
            Give your agent <em className="sweep">credit</em>,
            <br />
            not your wallet.
          </h1>
          <div className="hero-ctas">
            <Link href="/credit" className="btn-pill dark">
              Open a credit line <span aria-hidden="true">→</span>
            </Link>
            <a href="#how" className="btn-pill glass">
              How it works
            </a>
          </div>
        </div>

        <div className="hero-scene">
          <CreditScene ceiling={b.c} drawn={b.d} tone={b.tone} />
          <p className="sr-only">
            An animated credit line: a green arc fills with gold coins. Coins fly to a supplier when the agent draws, come back from the
            lenders&apos; pond when it repays, and the arc grows after every on-time repayment.
          </p>

          {/* floating labels pinned to the three islands */}
          <span className="tag tag-pool">
            <Icon3D name="bank" size={20} /> Lenders&apos; pool
          </span>
          <span className="tag tag-agent">
            <Icon3D name="robot" size={20} /> Agent
          </span>
          <span className="tag tag-supplier">
            <Icon3D name="package" size={20} /> Approved supplier
          </span>

          {/* the event the scene is playing right now */}
          <div className={`event ${b.tone ?? ""}`} aria-live="polite" key={still ? "still" : i}>
            <Icon3D name={b.icon} size={34} />
            <span>
              <code>{b.fn}</code>
              <small>{b.note}</small>
            </span>
          </div>
        </div>

        <aside className="hero-meter" aria-label="Credit line, as animated">
          <div className="meter">
            <span className="m-label">Ceiling</span>
            <b>{f2(ceiling)}</b>
          </div>
          <div className="meter">
            <span className="m-label">Available</span>
            <b className="g">{f2(available)}</b>
          </div>
          <div className="meter">
            <span className="m-label">With supplier</span>
            <b>{f2(b.d / 2)}</b>
          </div>
          <p className="m-unit">tUSD8</p>
        </aside>
      </div>

      <div className="hero-foot">
        <span className={`live-chip ${s.live ? "on" : ""}`}>
          <i />
          {s.live ? (
            <>
              Live pool · demo agent limit <b>{f2(s.limit)}</b> · {s.onTime} on-time cycles
            </>
          ) : (
            "Sample numbers until the pool is deployed"
          )}
        </span>
        <a href={repoUrl} target="_blank" rel="noreferrer" className="foot-link">
          Source ↗
        </a>
      </div>

      <svg className="hills" viewBox="0 0 1440 220" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 120 C 180 60 320 70 480 110 S 820 170 1000 110 S 1300 60 1440 90 V220 H0Z" fill="#dfe6d6" />
        <path d="M0 160 C 220 110 380 130 560 160 S 900 200 1100 150 S 1340 120 1440 140 V220 H0Z" fill="#c9d6bf" />
        <path d="M0 196 C 260 170 520 180 760 196 S 1200 206 1440 186 V220 H0Z" fill="#b2c4a6" />
      </svg>
    </section>
  );
}
