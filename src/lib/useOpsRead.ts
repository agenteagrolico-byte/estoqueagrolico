import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export function useOpsRead<T>(rpc:string,params:Record<string,unknown>,revision:number,enabled=true){
  const signature=JSON.stringify(params);
  const [attempt,setAttempt]=useState(0);
  const key=JSON.stringify([rpc,signature,revision,attempt]);
  const [result,setResult]=useState<{key:string;data?:T;error?:string}>();
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    async function load(){
      try{
        const res=await supabase!.rpc(rpc,JSON.parse(signature));
        if(res.error)throw new Error(res.error.message);
        if(res.data==null)throw new Error("Registro indisponível. Atualize a consulta.");
        if(live)setResult({key,data:res.data});
      }catch(e){if(live)setResult({key,error:e instanceof Error?e.message:String(e)});}
    }
    void load();
    return ()=>{live=false;};
  },[rpc,signature,key,enabled]);
  const visible=enabled && result?.key===key ? result : undefined;
  return {data:visible?.data,error:visible?.error,retry:()=>setAttempt(v=>v+1)};
}
