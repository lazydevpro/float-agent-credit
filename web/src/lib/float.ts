import { floatAbi } from "@aevum-kit/aevum";
import { formatUnits, type AbiEvent } from "viem";
import { short } from "@/lib/order";

/** tUSD8 has 6 decimals. */
export const DECIMALS = 6;
export const fmt = (v: bigint | undefined, digits = 2) =>
  v === undefined ? "—" : Number(formatUnits(v, DECIMALS)).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 4 });
export const floatEvents = floatAbi.filter((x) => x.type === "event") as AbiEvent[];

export function duration(seconds: number) {
  const s = Math.abs(Math.round(seconds));
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} days`;
}

/** One line of plain English for a Float event. MerchantSet returns "address|allowed" (the credit page parses it). */
export function describe(name: string, a: Record<string, unknown>): string {
  const n = (k: string) => fmt(a[k] as bigint);
  switch (name) {
    case "LineOpened":
      return `${n("collateral")} collateral, ${n("perDrawCap")} per purchase`;
    case "MerchantSet":
      return `${String(a.merchant)}|${String(a.allowed)}`;
    case "ApprovalApplied":
      return `limit ${n("limit")}, fee ${Number(a.feeBps) / 100}%, term ${duration(Number(a.term))}`;
    case "Drawn":
      return `paid ${short(String(a.merchant))} ${n("amount")} (+${n("fee")} fee)`;
    case "Repaid":
      return `${n("amount")} repaid, ${fmt((a.principalLeft as bigint) + (a.feesLeft as bigint))} left`;
    case "CycleClosed":
      return `${a.onTime ? "on time" : "late"} · ceiling now ${n("newCeiling")}`;
    case "Defaulted":
      return `${n("collateralSeized")} collateral seized, ${n("principalWrittenOff")} written off`;
    case "LineClosed":
      return `${n("collateralReturned")} collateral returned`;
    default:
      return "";
  }
}
