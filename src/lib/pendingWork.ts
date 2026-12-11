import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export type Decision = "waiting" | "reviewed" | "reprocess";
type Review = {at:string; decision:Decision; owner:string; actor:string; note:string};
export type PendingWork = {
  subject:"nf"|"invite"|"book"; id:string; label:string|null; opened:string; updated:string;
  expires:string|null; state:string; contact:string; reason:string; history:Review[];
};

export function usePendingWork(demo:boolean,revision:number,refresh:number,enabled=true) {
  const [rows,setRows] = useState<PendingWork[]>([]);
  const [error,setError] = useState("");
  const [loaded,setLoaded] = useState(false);
  useEffect(()=>{
    if(!enabled)return;
    let live=true, sequence=0;
    async function load() {
      const request=++sequence;
      try {
        const {data,error} = await supabase!.rpc("agrolico_ops_pending_work_v1");
        if(error) throw new Error(error.message);
        if(live && request===sequence) { setRows(data??[]); setError(""); setLoaded(true); }
      } catch(e) { if(live && request===sequence) setError(e instanceof Error?e.message:String(e)); }
    }
    if(demo) { setRows([]); setError(""); setLoaded(true); return; }
    void load();
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},60_000);
    const onVisible=()=>{if(document.visibilityState==="visible")void load();};
    document.addEventListener("visibilitychange",onVisible);
    return ()=>{live=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",onVisible);};
  },[demo,revision,refresh,enabled]);
  return {rows,error,loaded};
}
