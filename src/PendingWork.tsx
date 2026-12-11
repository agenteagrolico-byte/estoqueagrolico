import { useRef, useState, type FormEvent } from "react";
import { supabase } from "./lib/supabase";

import type { PendingWork, Decision } from "./lib/pendingWork";

const decisions = {waiting:"Aguardar informação", reviewed:"Informação conferida", reprocess:"Reavaliar a baixa"};
const invitationStates:Record<string,string> = {
  expired:"Convite expirado", undelivered:"Aguardando entrega", answerable:"Aguardando confirmação", review:"Resumo em revisão",
};
const dateText = (value:string) => new Date(value).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});

function age(value:string) {
  const hours = Math.max(0,Math.floor((Date.now()-Date.parse(value))/3_600_000));
  if (hours<1) return "menos de 1 hora";
  if (hours<24) return hours===1 ? "1 hora" : hours+" horas";
  const days = Math.floor(hours/24);
  return days===1 ? "1 dia" : days+" dias";
}

export function FollowUp({item,onReview,showReason=true}:{item:PendingWork;onReview?:()=>void;showReason?:boolean}) {
  const last=item.history[0];
  const lastChanged=last && Date.parse(last.at)>Date.parse(item.updated)?last.at:item.updated;
  return <div className="pending-follow-up">
    {item.subject==="invite" && <strong>{invitationStates[item.state]}</strong>}
    {showReason && <p>{item.reason}</p>}
    <p>Abertura há {age(item.opened)} · Última atualização há {age(lastChanged)} ({dateText(lastChanged)})</p>
    {item.expires && <p>Prazo do convite · {dateText(item.expires)}</p>}
    <p>{item.subject==="invite"?"Responsável pela confirmação":"Contato de origem"} · {item.contact}</p>
    {item.subject!=="invite" && <p>Responsável pelo acompanhamento · {last?.owner??"Ainda não atribuído"}</p>}
    {last && <details><summary>Histórico de acompanhamento ({item.history.length})</summary>
      {item.history.map((entry,i)=><p key={i}><strong>{decisions[entry.decision]}</strong> · {dateText(entry.at)}<br/>
      Responsável · {entry.owner}<br/>{entry.note}<br/><small>Registrado por {entry.actor}</small></p>)}
    </details>}
    {onReview && <button className="secondary-button" onClick={onReview}>Registrar acompanhamento</button>}
  </div>;
}

export function ReviewWork({item,reprocess=false,close,done}:{item:PendingWork;reprocess?:boolean;close:()=>void;done:(message:string)=>void}) {
  const [decision,setDecision] = useState<Decision>(reprocess?"reprocess":"waiting");
  const [owner,setOwner] = useState(item.history[0]?.owner??"");
  const [note,setNote] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const attempt=useRef<{payload:string;id:string}|null>(null);
  const submitting=useRef(false);
  async function save(event:FormEvent) {
    event.preventDefault();if(submitting.current)return;
    submitting.current=true;setBusy(true);setError("");
    try {
      const payload={subject:item.subject,subject_id:item.id,decision,owner:owner.trim(),note:note.trim()};
      const key=JSON.stringify(payload);
      if(attempt.current?.payload!==key)attempt.current={payload:key,id:crypto.randomUUID()};
      const res=await supabase!.rpc("agrolico_ops_record_pending_review_v1",{p:{...payload,operation_id:attempt.current.id}});
      if(res.error)throw new Error(res.error.message);
      done(res.data?.message??"Acompanhamento registrado.");
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{submitting.current=false;setBusy(false);}
  }
  return <div className="modal-backdrop"><section className="modal ops" role="dialog" aria-modal="true" aria-label="Acompanhamento da pendência">
    <form onSubmit={save}><h2>{reprocess?"Reavaliar a baixa do caderno":"Registrar acompanhamento"}</h2>
      <p>{item.subject==="book"?(item.label||"Caderno de campo"):("NF "+(item.label||"sem número"))} · {item.contact}</p>
      <label>Pessoa responsável pelo acompanhamento<input required maxLength={160} value={owner} onChange={e=>setOwner(e.target.value)}/></label>
      {reprocess?<p>Ao confirmar, o sistema pode dar baixa nas linhas conciliadas com o estoque.</p>:
      <label>Decisão<select value={decision} onChange={e=>setDecision(e.target.value as Decision)}>
        <option value="waiting">Aguardar informação</option><option value="reviewed">Informação conferida</option></select></label>}
      <label>{reprocess?"Evidência que autoriza a reavaliação":"Informação recebida ou próximo passo"}
        <textarea required maxLength={2000} rows={3} value={note} onChange={e=>setNote(e.target.value)}/></label>
      {error && <p role="alert">{error}</p>}
      <button className="primary-button" disabled={busy||!owner.trim()||!note.trim()}>{busy?"Registrando…":reprocess?"Confirmar reavaliação":"Salvar acompanhamento"}</button>
      <button className="secondary-button" type="button" disabled={busy} onClick={close}>Cancelar</button>
    </form></section></div>;
}
