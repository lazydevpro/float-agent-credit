import Image from "next/image";

/** Microsoft Fluent Emoji 3D (MIT), vendored in /public/3d. */
export type Icon3DName =
  | "bank"
  | "chart"
  | "check"
  | "coffee"
  | "coin"
  | "fishing"
  | "gem"
  | "herb"
  | "hourglass"
  | "jar"
  | "key"
  | "leaf"
  | "lock"
  | "moneybag"
  | "package"
  | "pen"
  | "prohibited"
  | "receipt"
  | "repeat"
  | "robot"
  | "rock"
  | "seedling"
  | "shield"
  | "snowflake"
  | "tree"
  | "wave";

export function Icon3D({ name, size = 48, className, alt = "" }: { name: Icon3DName; size?: number; className?: string; alt?: string }) {
  return <Image src={`/3d/${name}.png`} width={size} height={size} alt={alt} className={className} draggable={false} />;
}

/** Our own 3D dioramas, rendered from Dioramas.tsx by scripts/render-dioramas.sh. */
export type Scene3DName = "lend" | "open" | "underwrite" | "draw" | "repay" | "phish" | "over" | "freeze" | "ok";

export function Scene3D({ name, size = 240, alt = "" }: { name: Scene3DName; size?: number; alt?: string }) {
  return <Image src={`/3d/scene-${name}.png`} width={size} height={size} alt={alt} draggable={false} sizes={`${size}px`} />;
}
