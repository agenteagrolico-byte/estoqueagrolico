import { useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { StockItem } from "./types";
import { adjustmentPackage } from "./lib/inventory-operation";
import { demoUnitChange } from "./lib/demo";
import { supabase } from "./lib/supabase";

import { stockLabel, type UnitChangeRequest, type UnitQuote } from "./lib/unit-change";

type Attempt = {request:UnitChangeRequest; quote:UnitQuote};
const number = new Intl.NumberFormat("pt-BR",{maximumFractionDigits:6});
const fmt = (value:number|null) => value==null ? "—" : number.format(value);

export function UnitChangeDialog({item,actor,demo,close,done}:{
  item:StockItem; actor:string; demo:boolean; close:()=>void; done:(message:string)=>void;
}) {
  const key="agrolico:unit:"+actor+":"+item.stock_item_id;
  const [attempt,setAttempt]=useState<Attempt|null>(()=> {
    try { return JSON.parse(localStorage.getItem(key)??"null"); } catch { return null; }
  });
  const prior=attempt?.quote.expected;
  const origin=stockLabel(prior?.unit??item.unit);
  const known=prior ? adjustmentPackage({...item,unit:prior.unit,package_volume_liters:prior.volume,
    gallon_volume_liters:null,package_mass_kg:prior.mass}) : adjustmentPackage(item);
  const physical=["L","KG"].includes(origin);
  const [kind,setKind]=useState<"relabel"|"convert">(attempt?.request.action??"convert");
  const [dim,setDim]=useState(attempt?.request.dimension??known?.unit??(physical?origin:"L"));
  const [target,setTarget]=useState(attempt?.request.target_unit??(physical?(origin==="L"?"BD":"UN"):(known?.unit??"L")));
  const [oldSize,setOldSize]=useState(String(attempt?.request.old_size??known?.size??""));
  const [newSize,setNewSize]=useState(String(attempt?.request.new_size??""));
  const [reason,setReason]=useState(attempt?.request.reason??"");
  const [quote,setQuote]=useState<UnitQuote|null>(attempt?.quote??null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const acting=useRef(false);
  const candidates=[dim,...(dim==="L"?["BD","GL","UN"]:["UN"])].filter(u=>u!==origin);
  const effectiveTarget=kind==="relabel"?origin:target;
  const request:UnitChangeRequest={action:kind,stock_item_id:item.stock_item_id,target_unit:effectiveTarget,dimension:dim,
    old_size:physical?1:(known?.size??(Number(oldSize)||null)),new_size:effectiveTarget===dim?1:(Number(newSize)||null)};
  function chooseDimension(value:string) {
    setDim(value); setTarget(physical?(value==="L"?"BD":"UN"):value);
  }
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(acting.current)return;
    acting.current=true;setBusy(true);setError("");
    try {
      if(!quote) {
        const input={...request,preview:true};
        const res=demo?{data:demoUnitChange(input),error:null}:await supabase!.rpc("agrolico_inventory_change_unit_v1",{p:input});
        if(res.error||!res.data?.success)throw new Error(res.error?.message??res.data?.message??"Não foi possível calcular a prévia.");
        setQuote(res.data as UnitQuote);
      } else {
        const work=attempt??{quote,request:{...request,reason:reason.trim(),expected:quote.expected,operation_id:crypto.randomUUID()}};
        if(!work.request.reason)throw new Error("Informe a justificativa da alteração.");
        localStorage.setItem(key,JSON.stringify(work));
        setAttempt(work);
        const res=demo?{data:demoUnitChange(work.request),error:null}:await supabase!.rpc("agrolico_inventory_change_unit_v1",{p:work.request});
        if(res.error||!res.data?.success) {
          if(demo||["22023","40001","42501"].includes(res.error?.code??"")) {
            localStorage.removeItem(key);setAttempt(null);setQuote(null);
          }
          throw new Error(res.error?.message??res.data?.message??"Não foi possível registrar a alteração.");
        }
        localStorage.removeItem(key);
        done("Unidade do lote atualizada.");
      }
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir a operação.");}
    finally{acting.current=false;setBusy(false);}
  }
  return <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="unit-title">
    <header><div><h2 id="unit-title">Alterar unidade do lote</h2><p>{item.description}</p></div>
      <button aria-label="Fechar" disabled={busy} onClick={close}><X/></button></header>
    <form onSubmit={submit}>
      <fieldset className="inventory-mutation-fields" disabled={busy||!!quote}><div className="form-grid">
        <label>Operação<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
          <option value="convert">Converter unidade</option>
          {origin!==item.unit&&["L","KG","BD","GL","UN"].includes(origin)&&<option value="relabel">Padronizar rótulo para {origin}</option>}
        </select></label>
        {kind==="convert"&&<>
          <label>Medida física<select value={dim} disabled={physical||!!known||["BD","GL"].includes(origin)} onChange={e=>chooseDimension(e.target.value)}>
            <option value="L">Litros</option><option value="KG">Quilogramas</option>
          </select></label>
          {!physical&&<label>Conteúdo de 1 {item.unit} ({dim})<input type="number" min="0.0001" step="0.0001" required
            disabled={!!known} value={oldSize} onChange={e=>setOldSize(e.target.value)}/></label>}
          <label>Unidade de destino<select value={target} onChange={e=>setTarget(e.target.value)}>
            {candidates.map(u=><option key={u} value={u}>{u}</option>)}
          </select></label>
          {target!==dim&&<label>Conteúdo de 1 {target} ({dim})<input type="number" required min="0.0001" step="0.0001" value={newSize}
            onChange={e=>setNewSize(e.target.value)}/></label>}
        </>}
      </div></fieldset>
      {quote&&<><div className="adjustment-preview" aria-live="polite">
        <strong>Prévia da alteração</strong>
        <span>Saldo: {fmt(quote.expected.quantity)} {quote.expected.unit} → {fmt(quote.quantity)} {quote.unit}</span>
        <span>Custo unitário: R$ {fmt(quote.expected.cost)} → R$ {fmt(quote.cost)}</span>
        <span>Preço de venda unitário: R$ {fmt(quote.expected.sale)} → R$ {fmt(quote.sale)}</span>
        <span>Estoque mínimo: {fmt(quote.expected.minimum)} {quote.expected.unit} → {fmt(quote.minimum)} {quote.unit}</span>
        {kind==="convert"&&<span>Saldo físico: {fmt(quote.quantity*quote.new_size)} {dim}</span>}
      </div><label>Justificativa<textarea required disabled={!!attempt||busy} value={reason} onChange={e=>setReason(e.target.value)}/></label></>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <footer>{quote&&!attempt&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>setQuote(null)}>Rever unidade</button>}
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>Fechar</button>
        <button className="primary-button" disabled={busy||!!quote&&!reason.trim()}>{attempt?"Retomar alteração":quote?"Confirmar alteração":"Calcular prévia"}</button>
      </footer>
    </form></section></div>;
}
