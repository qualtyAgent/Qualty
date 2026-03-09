import { Activity } from "lucide-react";

/** Sample QA results displayed in the marquee ticker. */
const FEED_ITEMS = [
  { name: "DeFiApp123", status: "BROKEN", reason: "Staking transaction reverted", type: "error" },
  { name: "NFTLaunchpad", status: "VERIFIED", reason: "Mint flow successful", type: "success" },
  { name: "BridgeProtocol", status: "UNTESTABLE", reason: "RPC rate limit exceeded", type: "warning" },
  { name: "DexAggregator", status: "VERIFIED", reason: "Swap routed correctly", type: "success" },
  { name: "DAOPlatform", status: "BROKEN", reason: "Governance vote failed signature", type: "error" },
  { name: "YieldFarm", status: "VERIFIED", reason: "Deposit confirmed in 2.4s", type: "success" },
] as const;

/** Map feed item type → Tailwind text color class */
const STATUS_COLOR: Record<string, string> = {
  error: "text-red-400",
  success: "text-emerald-400",
  warning: "text-amber-400",
};

/**
 * Horizontal marquee ticker showing sample BROKEN / VERIFIED / UNTESTABLE results.
 * The items are tripled so the CSS `translateX(-50%)` animation loops seamlessly.
 */
export const LiveFeed: React.FC = () => {
  /* Triple the items for a seamless loop — when the first copy scrolls off-screen,
     the second copy is in the exact same visual position, so it looks continuous. */
  const marqueeItems = [...FEED_ITEMS, ...FEED_ITEMS, ...FEED_ITEMS];

  return (
    <div className="flex items-center overflow-hidden border-y border-white/12 bg-[#111111]/35 py-3">
      {/* "Live Feed" label pinned on the left */}
      <div
        className="bg-surface-0/50 z-10 flex shrink-0 items-center gap-2 border-r border-white/15 px-6 backdrop-blur-sm"
      >
        <Activity className="h-4 w-4 text-white/40" />
        <span className="font-mono text-[10px] tracking-[0.2em] text-white/45 uppercase">Live Feed</span>
      </div>

      {/* Scrolling marquee with fade masks on left and right edges */}
      <div
        className="relative flex-1 overflow-hidden"
        style={{ maskImage: "linear-gradient(to right, transparent, black 5%, black 95%, transparent)" }}
      >
        <div className="animate-marquee flex w-max">
          {marqueeItems.map((item, i) => (
            <div
              key={i}
              className="flex items-center gap-3 border-r border-white/12 px-6 font-mono text-xs whitespace-nowrap"
            >
              <span className="text-white/62">{item.name}</span>
              <span className="text-white/20">—</span>
              <span className={STATUS_COLOR[item.type]}>{item.status}</span>
              <span className="text-white/20">—</span>
              <span className="text-white/40">{item.reason}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
