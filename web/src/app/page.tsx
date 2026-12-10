import type { Metadata } from "next";
import { Inter_Tight } from "next/font/google";
import Link from "next/link";
import { CoinGarden } from "@/components/landing/CoinGarden";
import { Hero } from "@/components/landing/Hero";
import { Icon3D, Scene3D, type Icon3DName, type Scene3DName } from "@/components/landing/Icon3D";
import { PoolFacts } from "@/components/landing/PoolFacts";
import "./landing.css";

const italic = Inter_Tight({ subsets: ["latin"], weight: ["500", "600"], style: "italic", variable: "--font-tight-italic", display: "swap" });

export const metadata: Metadata = {
  title: { absolute: "Float · Credit lines for AI agents" },
  description:
    "Give your agent credit, not your wallet. Float lends AI agents working capital on QDay Aevum: the pool pays suppliers directly, limits are enforced on-chain, and on-time repayment raises the agent's ceiling.",
};

const STACK: { icon: Icon3DName; label: string }[] = [
  { icon: "wave", label: "QDay Aevum" },
  { icon: "coin", label: "tUSD8" },
  { icon: "bank", label: "ERC-4626 pool" },
  { icon: "pen", label: "EIP-712 underwriting" },
  { icon: "repeat", label: "EIP-3009 gasless repay" },
  { icon: "shield", label: "30 tests + fork test" },
  { icon: "rock", label: "Shanghai-safe bytecode" },
  { icon: "robot", label: "Agent API" },
];

const LOOP: { scene: Scene3DName; word: string; fn: string; who: string }[] = [
  { scene: "lend", word: "Lend", fn: "deposit()", who: "Lenders" },
  { scene: "open", word: "Open", fn: "openLine()", who: "Owner" },
  { scene: "underwrite", word: "Underwrite", fn: "applyApproval()", who: "Underwriter" },
  { scene: "draw", word: "Draw", fn: "draw()", who: "Agent" },
  { scene: "repay", word: "Repay", fn: "repay()", who: "Owner" },
];

const COMPARE: { k: string; icon: Icon3DName; a: string; b: string }[] = [
  { k: "Cash up front", icon: "moneybag", a: "The whole budget", b: "A small first-loss deposit" },
  { k: "Leaked agent key", icon: "key", a: "Drains the allowance", b: "Pays allowlisted suppliers only" },
  { k: "The limit", icon: "chart", a: "Typed in by hand", b: "Earned on-chain" },
  { k: "Good behaviour", icon: "seedling", a: "Nothing changes", b: "The ceiling grows" },
  { k: "Lenders", icon: "bank", a: "None", b: "Earn the fee" },
];

export default function Home() {
  return (
    <main className={`landing ${italic.variable}`}>
      <Hero />

      {/* ------------------------------------------------------------ marquee */}
      <section className="marquee" aria-label="Built with">
        <div className="marquee-track">
          {[...STACK, ...STACK].map((s, i) => (
            <span key={i} className="chip" aria-hidden={i >= STACK.length}>
              <Icon3D name={s.icon} size={28} />
              {s.label}
            </span>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------------ five stones */}
      <section id="how" className="sect how">
        <h2 className="h-2 center">
          One loop. <em className="sweep">Five calls.</em>
        </h2>
        <div className="stones">
          <svg className="stones-path" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
            <path d="M40 70 Q 140 0 240 70 T 440 70 T 640 70 T 840 70 T 1000 60" />
          </svg>
          <span className="traveler" aria-hidden="true">
            <span>
              <Icon3D name="coin" size={40} />
            </span>
          </span>
          <ol>
            {LOOP.map((s, i) => (
              <li key={s.fn} style={{ "--i": i } as React.CSSProperties}>
                <span className="float-icon">
                  <Scene3D name={s.scene} />
                </span>
                <b>{s.word}</b>
                <code>{s.fn}</code>
                <small>{s.who}</small>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------------------ the contract says no */}
      <section id="trust" className="sect">
        <h2 className="h-2 center">
          The agent asks. <em className="sweep">The contract decides.</em>
        </h2>
        <div className="tiles">
          <article className="tile t-phish">
            <div className="tile-scene" aria-hidden="true">
              <Scene3D name="phish" />
            </div>
            <code className="rev">MerchantNotAllowed</code>
            <p>Injected invoice to an unknown address.</p>
          </article>

          <article className="tile t-over">
            <div className="tile-scene" aria-hidden="true">
              <Scene3D name="over" />
            </div>
            <code className="rev">OverLimit</code>
            <p>More than the earned limit or the per-draw cap.</p>
          </article>

          <article className="tile t-freeze">
            <div className="tile-scene" aria-hidden="true">
              <Scene3D name="freeze" />
            </div>
            <code className="rev">Frozen()</code>
            <p>The owner hit freeze. One click, instant.</p>
          </article>

          <article className="tile t-ok">
            <div className="tile-scene" aria-hidden="true">
              <Scene3D name="ok" />
            </div>
            <code className="ok">Drawn</code>
            <p>Approved supplier, within limits. Paid by the pool.</p>
          </article>
        </div>
        <p className="center">
          <Link href="/credit" className="btn-pill dark">
            Try the injection yourself <span aria-hidden="true">→</span>
          </Link>
        </p>
      </section>

      {/* ------------------------------------------------------------ coin garden */}
      <section className="sect">
        <h2 className="h-2 center">
          Credit that <em className="sweep">grows</em> with every repayment.
        </h2>
        <CoinGarden />
      </section>

      {/* ------------------------------------------------------------ live numbers */}
      <section className="sect">
        <div className="band">
          <p className="band-kicker">
            <i /> Live on QDay Aevum
          </p>
          <PoolFacts />
        </div>
      </section>

      {/* ------------------------------------------------------------ allowance vs float */}
      <section className="sect">
        <h2 className="h-2 center">
          An allowance, <em className="sweep">or a credit line?</em>
        </h2>
        <div className="versus">
          <span className="vs-corner" aria-hidden="true" />
          <div className="vs-head vs-a">
            <span className="vs-obj">
              <Icon3D name="jar" size={120} />
              <span className="vs-badge">
                <Icon3D name="lock" size={44} />
              </span>
            </span>
            <b>Prepaid allowance</b>
          </div>
          <div className="vs-head vs-b">
            <span className="vs-obj">
              <Icon3D name="coin" size={120} />
              <span className="vs-badge">
                <Icon3D name="seedling" size={48} />
              </span>
            </span>
            <b>Float</b>
          </div>
          {COMPARE.map((r) => (
            <div className="vs-row" key={r.k}>
              <span className="vs-k">
                <Icon3D name={r.icon} size={30} /> {r.k}
              </span>
              <span className="vs-a">
                <Icon3D name="prohibited" size={20} /> {r.a}
              </span>
              <span className="vs-b">
                <Icon3D name="check" size={20} /> {r.b}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------------ CTA */}
      <section className="cta">
        <h2 className="h-cta">
          Let your <Icon3D name="robot" size={72} className="inline-3d" /> agent buy on <Icon3D name="coin" size={72} className="inline-3d" />{" "}
          <em className="sweep">credit.</em>
        </h2>
        <div className="hero-ctas center">
          <Link href="/credit" className="btn-pill dark">
            Open a credit line <span aria-hidden="true">→</span>
          </Link>
          <Link href="/activity" className="btn-pill glass">
            See activity
          </Link>
        </div>
        <svg className="hills foot-hills" viewBox="0 0 1440 260" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 140 C 200 70 380 90 560 130 S 900 190 1100 120 S 1340 70 1440 100 V260 H0Z" fill="#cfd8c8" />
          <path d="M0 180 C 240 130 420 150 620 180 S 980 220 1180 170 S 1380 140 1440 160 V260 H0Z" fill="#a9bd9b" />
          <path d="M0 220 C 280 190 560 200 820 216 S 1240 230 1440 206 V260 H0Z" fill="#4f7a48" />
        </svg>
        <footer className="foot">
          <span>Float · Aevum Builder Challenge #1 · testnet only, test tokens only</span>
          <span>
            <Link href="/docs">Docs</Link> · <Link href="/setup">Setup</Link> · Starter Kit (MIT, PQA Labs) · 3D icons: Fluent Emoji (MIT, Microsoft) · Moss, grass, rock: Poly Haven (CC0) · Scene art: generated with Nano Banana 3 (Google)
          </span>
        </footer>
      </section>
    </main>
  );
}
