#!/usr/bin/env zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Open the agent's grant on the film rig's desk (:8710) if none is open: the first GRANT_MARKETS (default 3) meme
# markets in the live grant catalog, $PER per trade (default 10), $TOTAL in all (default 40), for 2 hours. The rig's
# pad simulator holds YES 3.8 s to sign it. Film/rehearsal on the local fork only.
set -euo pipefail
DESK=http://127.0.0.1:8710
AUTH="authorization: Bearer ${PAD_TOKEN:-xorr-film}"
STATUS=$(curl -s -m 30 -H "$AUTH" "$DESK/grant")
if node -e 'const g=JSON.parse(process.argv[1]);process.exit(g.grant&&!g.grant.revokedAt&&g.chain?0:1)' "$STATUS"; then
  echo "grant already open"; exit 0
fi
BODY=$(curl -s -m 60 -H "$AUTH" "$DESK/grant/catalog" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  const c=JSON.parse(s), m=(c.memes||[]).slice(0,+(process.env.GRANT_MARKETS||3)).map(x=>x.address);
  if(!m.length){console.error("Setup required: no markets in the grant catalog");process.exit(1)}
  console.log(JSON.stringify({markets:m,perTradeUsd:+(process.env.PER||10),totalUsd:+(process.env.TOTAL||40),expiresInMin:120}));
})')
curl -s -m 120 -H "$AUTH" -H "content-type: application/json" -X POST "$DESK/grant/open" -d "$BODY" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  const g=JSON.parse(s);
  console.log(g.error ? "grant: "+g.error : "grant open: "+(g.markets||[]).map(m=>m.token||m.symbol).join(", ")+" · $"+g.perTradeUsd+"/trade · $"+g.totalUsd+" · "+String(g.signature).slice(0,12));
})'
