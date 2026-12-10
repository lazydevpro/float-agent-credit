"use client";

import { useMemo, useState } from "react";
import { Icon3D } from "./Icon3D";

// Same numbers as the deployed pool (DeployFloat.s.sol defaults) and Float.ceilingOf():
//   ceiling = min(MAX, (BASE + 50% of principal repaid on time) / (1 + late cycles)); any default -> 0
const BASE = 2;
const GROWTH = 0.5;
const MAX = 1000;
const CYCLES = 8;

/** Each cycle the agent borrows its full ceiling and repays it; one cycle may be late. */
function simulate(lateAt: number | null) {
  let repaid = 0;
  let late = 0;
  const out: { ceiling: number; late: boolean; hurt: boolean }[] = [];
  for (let i = 0; i < CYCLES; i++) {
    const ceiling = Math.min(MAX, (BASE + GROWTH * repaid) / (1 + late));
    const isLate = i === lateAt;
    out.push({ ceiling, late: isLate, hurt: late > 0 });
    if (isLate) late += 1;
    else repaid += ceiling;
  }
  return out;
}

/** A row of coin stacks, one per cycle, each topped by a sprout. A late cycle wilts everything after it. */
export function CoinGarden() {
  const [lateAt, setLateAt] = useState<number | null>(null);
  const stacks = useMemo(() => simulate(lateAt), [lateAt]);
  const top = Math.max(...stacks.map((s) => s.ceiling));
  const last = stacks.at(-1)!.ceiling;

  return (
    <div className="garden">
      <div className="garden-readout">
        <span className="g-big">{last.toFixed(2)}</span>
        <span className="g-unit">tUSD8 ceiling after {CYCLES} cycles</span>
        <button type="button" className={`btn-pill ${lateAt === null ? "outline" : "warn"} sm`} onClick={() => setLateAt(lateAt === null ? 3 : null)}>
          <Icon3D name="hourglass" size={18} /> {lateAt === null ? "Make cycle 4 late" : "Pay everything on time"}
        </button>
      </div>

      <ol className="stacks" aria-label="Ceiling per repayment cycle">
        {stacks.map((s, i) => {
          const coins = Math.max(1, Math.round((s.ceiling / top) * 20));
          return (
            <li key={i} className={`${s.hurt ? "wilt" : ""} ${s.late ? "late" : ""}`} style={{ "--n": i } as React.CSSProperties}>
              <span className="sprout" aria-hidden="true">
                <Icon3D name={s.late ? "hourglass" : s.hurt ? "leaf" : "seedling"} size={40} />
              </span>
              <span className="coins" aria-hidden="true">
                {Array.from({ length: coins }, (_, k) => (
                  <i key={k} style={{ "--k": k } as React.CSSProperties} />
                ))}
              </span>
              <span className="stack-val">{s.ceiling.toFixed(1)}</span>
              <span className="sr-only">
                Cycle {i + 1}: ceiling {s.ceiling.toFixed(2)} tUSD8{s.late ? ", repaid late" : ""}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="garden-soil" aria-hidden="true" />
    </div>
  );
}
