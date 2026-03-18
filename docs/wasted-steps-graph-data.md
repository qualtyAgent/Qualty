# Browser Agent v0.40 — Wasted Steps Per Claim (Baseline)

**Methodology:** Every investigator step in every available trace (45 traces, 119 claims, 1024 steps) was manually classified as PRODUCTIVE or WASTED by reading the full transcript. "Wasted" means the step did not contribute to the final verdict — including URL guessing 404s, clicking disabled/obscured elements, redundant snapshots, wait/snapshot cycling, retrying failed actions, and continuing after conclusive evidence.

**Aggregate stats:**
- Total traces analyzed: 45
- Total claims: 119
- Total investigator steps: 1,024
- Total wasted steps: 482
- **Overall waste rate: 47.1%**
- **Average wasted steps per claim: 4.1**

## Graph Data (X = trace index chronological, Y = wasted steps per claim)

| # | Date | Site | Wasted/Claim |
|---|------|------|-------------|
| 1 | Mar 7 23:58 | zauthx402.com | 6.7 |
| 2 | Mar 8 00:01 | zauthx402.com | 4.3 |
| 3 | Mar 8 00:07 | zauthx402.com | 2.7 |
| 4 | Mar 8 00:19 | zauthx402.com | 3.3 |
| 5 | Mar 8 00:21 | zauthx402.com | 3.3 |
| 6 | Mar 9 21:34 | rentaclaw.io | 7.0 |
| 7 | Mar 9 21:58 | rentaclaw.io | 11.0 |
| 8 | Mar 9 22:04 | rentaclaw.io | 9.0 |
| 9 | Mar 9 22:08 | rentaclaw.io | 9.0 |
| 10 | Mar 9 22:15 | rentaclaw.io | 9.0 |
| 11 | Mar 9 22:33 | rentaclaw.io | 9.0 |
| 12 | Mar 9 22:46 | rentaclaw.io | 7.7 |
| 13 | Mar 10 00:12 | rentaclaw.io | 5.3 |
| 14 | Mar 11 15:28 | polyedgeapp.xyz | 4.3 |
| 15 | Mar 15 18:36 | zauthx402.com | 6.3 |
| 16 | Mar 15 19:45 | zauthx402.com | 9.3 |
| 17 | Mar 15 19:53 | zauthx402.com | 8.0 |
| 18 | Mar 15 20:15 | zauthx402.com | 5.0 |
| 19 | Mar 15 20:33 | zauthx402.com | 6.0 |
| 20 | Mar 15 20:51 | ghostwareos.com | 4.3 |
| 21 | Mar 15 21:17 | vortexdeployer.com | 7.0 |
| 22 | Mar 15 21:28 | vortexdeployer.com | 5.0 |
| 23 | Mar 15 21:34 | vortexdeployer.com | 4.0 |
| 24 | Mar 15 21:52 | vortexdeployer.com | 1.0 |
| 25 | Mar 15 21:52 | vortexdeployer.com | 0.0 |
| 26 | Mar 15 21:53 | vortexdeployer.com | 0.3 |
| 27 | Mar 15 21:58 | vortexdeployer.com | 0.7 |
| 28 | Mar 15 21:59 | vortexdeployer.com | 1.0 |
| 29 | Mar 15 22:00 | vortexdeployer.com | 1.0 |
| 30 | Mar 15 22:02 | vortexdeployer.com | 0.0 |
| 31 | Mar 15 23:14 | vortexdeployer.com | 1.3 |
| 32 | Mar 15 23:14 | pump.fun | 3.0 |
| 33 | Mar 15 23:14 | ghostwareos.com | 2.0 |
| 34 | Mar 15 23:22 | pump.fun | 2.7 |
| 35 | Mar 16 07:32 | pump.fun | 4.0 |
| 36 | Mar 16 10:16 | pyroplay.tv | 2.7 |
| 37 | Mar 16 11:04 | pump.fun | 3.7 |
| 38 | Mar 16 11:09 | pyroplay.tv | 4.7 |
| 39 | Mar 17 20:31 | wifagent.solhost.xyz | 5.0 |
| 40 | Mar 17 20:41 | spiralterminal.com | 1.7 |
| 41 | Mar 17 21:20 | apeos.solhost.xyz | 5.3 |
| 42 | Mar 17 21:23 | agents.hyper.space | 0.0 |
| 43 | Mar 17 22:30 | mechahitlerpump.com | 5.0 |
| 44 | Mar 18 00:01 | pyroplay.tv | 3.0 |
| 45 | Mar 18 00:02 | mythicoracle.ai | 8.0 |

## Top 5 Waste Patterns (by frequency across all traces)

| Pattern | Steps wasted | % of all waste |
|---------|-------------|----------------|
| **Wait/snapshot cycling on unchanged pages** | ~110 | 23% |
| **Retrying disabled/obscured elements** | ~95 | 20% |
| **URL guessing that 404'd** | ~80 | 17% |
| **Continuing after conclusive evidence** | ~70 | 15% |
| **run_javascript probes returning nothing useful** | ~55 | 11% |
| Other (redundant snapshots, wrong page nav, etc.) | ~72 | 15% |

## Per-Site Waste Rates

| Site | Traces | Claims | Steps | Wasted | Waste% | Avg Wasted/Claim |
|------|--------|--------|-------|--------|--------|-----------------|
| rentaclaw.io | 8 | 14 | 190 | 111 | 58% | 7.9 |
| zauthx402.com | 10 | 30 | 328 | 165 | 50% | 5.5 |
| vortexdeployer.com | 11 | 33 | 165 | 64 | 39% | 1.9 |
| pump.fun | 4 | 12 | 90 | 40 | 44% | 3.3 |
| pyroplay.tv | 3 | 9 | 86 | 31 | 36% | 3.4 |
| ghostwareos.com | 2 | 6 | 69 | 19 | 28% | 3.2 |
| apeos.solhost.xyz | 1 | 3 | 22 | 16 | 73% | 5.3 |
| polyedgeapp.xyz | 1 | 3 | 32 | 13 | 41% | 4.3 |
| mythicoracle.ai | 1 | 1 | 15 | 8 | 53% | 8.0 |
| mechahitlerpump.com | 1 | 1 | 10 | 5 | 50% | 5.0 |
| spiralterminal.com | 1 | 3 | 11 | 5 | 45% | 1.7 |
| wifagent.solhost.xyz | 1 | 1 | 6 | 5 | 83% | 5.0 |
| agents.hyper.space | 1 | 3 | 0 | 0 | 0% | 0.0 |

## Notes

- The vortexdeployer.com traces (#24-30) show low waste because the site has a Cloudflare CAPTCHA — the agent learned to detect and declare it quickly (3 steps per claim). These are "easy" runs that pull the average down.
- Excluding the trivial CAPTCHA-blocked runs, the average waste climbs to ~5.5 wasted steps per claim.
- rentaclaw.io is the worst offender because all rental agents were already rented (disabled buttons), and the investigator kept retrying the same disabled Rent Now button across multiple approaches.
- The v0.41 changes (auto-flag on evidence, tool response clarity, timeline to Judge, evidence gate removal) primarily target the URL-guessing 404s and evidence gate false-untestable patterns. The wait/snapshot cycling and retrying disabled elements are deeper investigator behavior issues that would need prompt/tool-level changes beyond v0.41.
