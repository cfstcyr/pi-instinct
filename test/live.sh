#!/usr/bin/env bash
# Live end-to-end on real devices: real model, real tools, every change undone by the next step.
# Run from a Pi project whose tools are enabled for instinct. Usage: test/live.sh [project-dir] [model]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "${1:-$HOME/code/local/bot}"
model=${2:-clairic}
sess=$(mktemp -d); mkdir -p "$here/proof"; log="$here/proof/live-$(date +%F-%H%M).log"
run() {
	echo "### $(date +%T) USER: $1" | tee -a "$log"
	pi --session-dir "$sess" --continue --mode json --model "instinct/$model" -p "$1" </dev/null 2>&1 | node -e '
		let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const l of s.split("\n")){let e;try{e=JSON.parse(l)}catch{continue}
		if(e.type!=="message_end")continue;const m=e.message;
		if(m.role==="assistant"){if(m.errorMessage)console.log("ERROR:",m.errorMessage);for(const c of m.content){if(c.type==="toolCall")console.log("MODEL → tool call",c.name,JSON.stringify(c.arguments));if(c.type==="text")console.log("ENGINE REPLY:",c.text)}}
		if(m.role==="toolResult")console.log("TOOL RESULT:",m.content.map(c=>c.text).join("").slice(0,500),"| nested:",(m.nestedCalls?.calls??[]).map(c=>c.name.replace("mcp__","")+"="+c.status).join(", "))}})' | tee -a "$log"
}
# One message, two parts (run together).
run "mets le volume de la cuisine à 25 et le salon à 18"
# Follow-up on the previous turn.
run "et la chambre aussi"
# Ordered steps, and undo of the volumes.
run "remets la cuisine à 29, puis le salon à 20, puis la chambre à 3"
# Lights: two rooms, then back.
run "éteins la cuisine et la chambre"
run "allume la cuisine à 30% et la chambre"
run "quelle heure est-il ?"
echo "log: $log"
