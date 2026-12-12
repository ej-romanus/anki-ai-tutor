// Run against the unchanged Classic implementation in the full checkout.
require(require("path").resolve(process.argv[2]))
const K=globalThis.OSRCore
const now=new Date(2026,10,20,12)
K.clock.now=()=>+now
const col = Object.create(K.Col.prototype)
col.deck={}
col.cconf=()=>K.DEFAULT_CONF
col.dueByDay=()=>({[K.today()+7]:9,[K.today()+12]:2})
let results=[]
for (let phase=0; phase<=3; ++phase) {
  for (let elapsed of [0,1,4,12,50,120]) {
    for(let id of [17,345678,1725912831427]) {
      let card={id,type:phase,queue:phase,reps:phase?5:0,left:phase===1?1:0,ivl:phase===2?9:0}
      if(phase) Object.assign(card,{s:8.2,d:5.7,lastReview:+new Date(2026,10,20-elapsed,12)/1000})
      const states=col.nextStates(card)
      for(let g=1;g<=4;g++){
        const {s,d,secs,type}=states[g]
        results.push([phase,elapsed,id,g,s,d,secs,type])
      }
    }
  }
}
console.log(JSON.stringify(results))
