"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { DioramaName } from "@/components/landing/Dioramas";

const Stage = dynamic(() => import("@/components/landing/Dioramas"), { ssr: false });

export function RenderClient({ name }: { name: string }) {
  const [png, setPng] = useState("");
  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; overflow: hidden; } nextjs-portal { display: none !important; }`}</style>
      <div style={{ position: "fixed", inset: 0 }}>
        <Stage name={name as DioramaName} onReady={setPng} />
      </div>
      {/* scripts/render-dioramas.sh reads this back with --dump-dom */}
      <pre id="png" hidden>
        {png}
      </pre>
    </>
  );
}
