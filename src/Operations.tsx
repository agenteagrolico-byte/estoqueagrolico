import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "./lib/supabase";

type Lot = { id: string; name: string; description: string; qty: number; unit: string; liters: number|null; kg: number|null; expiry: string|null; batch: string|null; nf: string|null; original: string|null; issuer: string|null; code: string|null; presentation: string|null; volume: number|null; mass: number|null; identity_status?:string; packaged: boolean };
type Amount = {name:string; quantity:number; unit:string; reason?:string};
type Line = {row:number; ignored?:boolean; name:string|null; recipe:string|null; calculations:string|null; posted:Amount|null; pending:Amount|null; lots:{nf:string|null;batch:string|null;quantity:number;unit:string}[]|null};
type Book = {id:string;operation:string|null;day:string|null;farm:string|null;photo:string;request:string|null;status:string|null;editable:boolean;blockers:string[]|null;lines:Line[]};
type Snapshot = {lots:Lot[];books:Book[]};
type Selection = {lot:Lot; task?:"size"|"name"} | {book:Book;line:Line};
const number = (n:number) => n.toLocaleString("pt-BR",{maximumFractionDigits:4});
const key = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
const pendingSize = (lot:Lot) => lot.packaged && lot.volume == null && lot.mass == null && lot.qty > 0;
const lineBlocker = (book:Book,row:number) => book.blockers?.find(message=>new RegExp("^Linha "+row+"(?:\\D|$)").test(message));
const title = (b:Book) => [b.operation || "Caderno de campo",b.day?.split("-").reverse().join("/"),b.farm].filter(Boolean).join(" · ");
const demoData:Snapshot={books:[],lots:[]};

export default function Operations({writable,demo,revision}:{writable:boolean;demo:boolean;revision:number}) {
  const [data,setData]=useState<Snapshot|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [tab,setTab]=useState("Pendências");
  const [query,setQuery]=useState("");
  const [selection,setSelection]=useState<Selection|null>(null);
  const [removal,setRemoval]=useState<{book:Book;line:Line}|null>(null);
  const [reason,setReason]=useState("");
  const [removing,setRemoving]=useState(false);
  const [removalError,setRemovalError]=useState("");
  const [delivery,setDelivery]=useState<{received:number;prepared:number;sent:number;waiting_hours:number|null;with_reply_correction:number;open:{id:string;state:string;attempts:number;last_error:string|null}[]}|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [photo,setPhoto]=useState<{id:string;url:string}|null>(null);
  useEffect(()=>{
    let live=true;
    setError("");
    async function fetchData(){
      if(demo){setData(demoData);return;}
      const [res,journey]=await Promise.all([supabase!.rpc("agrolico_ops_snapshot_v1"),supabase!.rpc("agrolico_panel_delivery_v1")]);
      if(live){if(journey.error)setError(journey.error.message);else setDelivery(journey.data);}
      if(live){if(res.error)setError(res.error.message);else setData(res.data);}
    }
    void fetchData().catch(e=>{if(live)setError(String(e));});
    return ()=>{live=false;};
  },[demo,revision,refresh]);
  async function openPhoto(b:Book){
    const res=await supabase!.storage.from("agrolico-cadernos").createSignedUrl(b.photo,300);
    if(res.error)setError(res.error.message);else setPhoto({id:b.id,url:res.data.signedUrl});
  }
  async function reviewDelivery(id:string){
    const evidence=window.prompt("Após conferir a conversa, registre a evidência de que esta resposta não foi entregue.");
    if(!evidence?.trim())return;
    const res=await supabase!.rpc("agrolico_review_delivery_v1",{p_job:id,p_evidence:evidence});
    if(res.error)setError(res.error.message);else{setNotice("Resposta recolocada na fila de envio.");setRefresh(v=>v+1);}
  }
  async function reviewLegacy(b:Book){
    if(!window.confirm("Reavaliar este caderno e dar baixa nas linhas conciliadas com o estoque?"))return;
    const res=await supabase!.rpc("agrolico_ops_resolve_v1",{p:{kind:"legacy",request:b.request,evidence:"Reavaliação do caderno histórico selecionado pelo operador."}});
    if(res.error)setError(res.error.message);else{setNotice(res.data.message);setRefresh(v=>v+1);}
  }
  const lots=data?.lots??[];
  async function removeLine(event:FormEvent){
    event.preventDefault();
    if(!removal || !reason || removing)return;
    setRemoving(true);
    setRemovalError("");
    try{
      const {book,line}=removal;
      const res=await supabase!.rpc("agrolico_panel_ignore_notebook_line_v1",{p_request:book.request,p_row:line.row,p_reason:reason});
      if(res.error || !res.data?.ignored)throw new Error(res.error?.message || "Não foi possível excluir a linha.");
      setRemoval(null);
      setNotice(`Linha ${line.row} excluída das pendências.`);
      setRefresh(v=>v+1);
    }catch(e){setRemovalError(e instanceof Error?e.message:String(e));}
    finally{setRemoving(false);}
  }
  const books=data?.books??[];
  const groups=new Map<string,Lot[]>();
  for(const lot of lots){
    const id=key(lot.name || lot.description);
    groups.set(id,[...(groups.get(id)??[]),lot]);
  }
  function lotRow(l:Lot,task?:"size"|"name"){
    return <div className="ops-row" key={l.id}><div><strong>{l.name}</strong><small>{[l.nf && "NF "+l.nf,l.batch && "Lote "+l.batch,l.expiry && "Validade "+l.expiry.split("-").reverse().join("/")].filter(Boolean).join(" · ") || "Cadastro avulso"}</small>
    <span>{number(l.qty)} {l.unit}{l.volume ? " · "+number(l.volume)+" L por embalagem" : l.mass ? " · "+number(l.mass)+" kg por embalagem" : ""}</span></div>
    {writable && l.nf && <button className="secondary-button" onClick={()=>setSelection({lot:l,task})}>{task==="name"?"Corrigir nome":task==="size"?"Informar conteúdo":"Revisar cadastro"}</button>}</div>;
  }
  function bookRow(b:Book,line:Line){
    const amount=line.posted??line.pending;
    const problem=lineBlocker(b,line.row);
    return <div className="ops-row" key={line.row}><div><strong>{amount?.name || line.name || "Produto a identificar"}</strong>
    <span>{amount?number(amount.quantity)+" "+(amount.unit??""):line.calculations} · {line.ignored ? "Desconsiderado para baixa":line.posted || line.lots?.length ? "Baixa registrada":line.pending?"Aplicação registrada · entrada a conciliar":problem?"Em revisão":"Extraído"}</span>
    {line.pending?.reason && !problem && <small>{line.pending.reason}</small>}{line.recipe && <small>Receituário {line.recipe}</small>}{problem && <small>{problem}</small>}
    {line.lots?.map((l,i)=><small key={i}>{l.nf?"NF "+l.nf:"Cadastro avulso"} · {l.batch || "Sem lote informado"} · {number(l.quantity)} {l.unit}</small>)}</div>
    {writable && b.status==="blocked" && !line.ignored && !line.posted && !line.lots?.length && <div>
      {b.editable && <button className="secondary-button" onClick={()=>setSelection({book:b,line})}>Escolher lote de origem</button>}
      {tab==="Pendências" && <button className="secondary-button" onClick={()=>{setRemoval({book:b,line});setReason("");setRemovalError("");}}>Excluir linha</button>}
    </div>}</div>;
  }
  return <section className="panel ops"><nav aria-label="Operações do estoque">{["Pendências","Cadernos","Produtos","Entregas"].map(t=><button key={t} className={t===tab?"primary-button":"secondary-button"} aria-pressed={t===tab} onClick={()=>{setTab(t);setQuery("");}}>{t}</button>)}</nav>
  {error && <p role="alert">{error} <button onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</button></p>}{notice && <p role="status">{notice}</p>}
  {!data && !error && <p>Carregando operações…</p>}
  {data && tab==="Pendências" && <div className="work-queue">
    <h2>O que precisa de atenção?</h2>
    {!writable && <p>Seu acesso permite consultar as pendências. Um operador pode resolvê-las.</p>}
    {books.filter(b=>b.status==="blocked" && b.editable).map(b=><section key={b.id}>
      <h3>Completar a baixa · {title(b)}</h3>
      <p>Escolha a entrada usada para cada produto abaixo. As linhas já baixadas estão no histórico do caderno.</p>
      {b.lines.filter(l=>!l.ignored && !l.posted).map(l=>bookRow(b,l))}
      {!b.lines.length && <p>{b.blockers?.join(" ")}</p>}
    </section>)}
    {books.some(b=>b.status==="blocked" && !b.editable) && <details><summary>Revisar cadernos antigos ({books.filter(b=>b.status==="blocked" && !b.editable).length})</summary>
      <p>Abra um caderno e confira as anotações antes de autorizar a baixa dos produtos encontrados.</p>
      {books.filter(b=>b.status==="blocked" && !b.editable).map(b=><details key={b.id}><summary>{title(b)}</summary>
        {b.lines.filter(l=>!l.ignored).map(l=>bookRow(b,l))}{b.blockers?.map((msg,i)=><small key={i}>{msg}</small>)}
        {b.photo && <button onClick={()=>void openPhoto(b)}>Consultar foto</button>}{photo?.id===b.id && <img src={photo.url} alt="Caderno de campo original"/>}
        {writable && <button className="secondary-button" onClick={()=>void reviewLegacy(b)}>Reavaliar este caderno</button>}
      </details>)}</details>}
    {lots.some(l=>l.identity_status==="needs_confirmation") && <details><summary>Confirmar nomes de produtos ({lots.filter(l=>l.identity_status==="needs_confirmation").length})</summary>
      <p>Compare a descrição fiscal com o nome do produto e registre a grafia correta.</p>{lots.filter(l=>l.identity_status==="needs_confirmation").map(l=>lotRow(l,"name"))}</details>}
    {lots.some(pendingSize) && <details><summary>Informar conteúdo das embalagens ({lots.filter(pendingSize).length})</summary>
      <p>Informe quantos litros ou quilos contém uma embalagem para que o sistema consiga dar baixa na unidade do caderno.</p>{lots.filter(pendingSize).map(l=>lotRow(l,"size"))}</details>}
    {!books.some(b=>b.status==="blocked") && !lots.some(l=>pendingSize(l)||l.identity_status==="needs_confirmation") && <p>Nenhuma pendência de caderno ou cadastro.</p>}
  </div>}
  {tab==="Entregas" && <><h2>WhatsApp · últimas 24 horas</h2>{delivery ? <><p>{delivery.received} mensagens recebidas · {delivery.prepared} respostas preparadas · {delivery.sent} envios aceitos</p><p>Cadernos com correção por mensagem: {delivery.with_reply_correction} · espera média das conciliações abertas: {delivery.waiting_hours ?? 0} h</p>{delivery.open.map(j=><div className="ops-row" key={j.id}>{j.state==="review"?"Revisar entrega":j.state==="uncertain"?"Verificando na Uazapi":"Na fila"} · {j.attempts} tentativa(s) {j.last_error}{writable && j.state==="review" && <button onClick={()=>void reviewDelivery(j.id)}>Reenviar resposta</button>}</div>)}</>:<p>Sem dados de entrega.</p>}</>}
  {(tab==="Produtos" || tab==="Cadernos") && <input aria-label="Pesquisar nas operações" placeholder={tab==="Produtos"?"Produto, descrição fiscal ou NF":"Operação, data ou propriedade"} value={query} onChange={e=>setQuery(e.target.value)}/>}
  {data && tab==="Cadernos" && <>{books.filter(b=>key(title(b)).includes(key(query))).map(b=><details key={b.id}><summary>{title(b)}</summary>{b.photo && <button className="secondary-button" onClick={()=>void openPhoto(b)}>Ver foto original</button>}{photo?.id===b.id && <img src={photo.url} alt="Caderno de campo original"/>}{b.lines.map(l=>bookRow(b,l))}</details>)}{!books.some(b=>key(title(b)).includes(key(query))) && <p>Nenhum caderno encontrado.</p>}</>}
  {data && tab==="Produtos" && <>{[...groups].filter(([id,ls])=>id.includes(key(query))||ls.some(l=>key([l.original,l.nf,l.description].join(" ")).includes(key(query)))).map(([id,ls])=>{
    const totals=new Map<string,number>();
    for(const l of ls){const u=l.liters!=null?"L":l.kg!=null?"KG":l.unit;totals.set(u,(totals.get(u)??0)+(l.liters??l.kg??l.qty));}
    return <details key={id}><summary>{ls[0].name} · {[...totals].map(([u,n])=>number(n)+" "+u).join(" + ")} · {ls.length} lote(s)</summary>{ls.map(l=>lotRow(l))}</details>;
  })}{!groups.size && <p>Nenhum produto cadastrado.</p>}</>}
  {selection && data && <Resolution selection={selection} lots={lots} close={()=>setSelection(null)} done={s=>{setSelection(null);setNotice(s);setRefresh(v=>v+1);}}/>}
  {removal && <div className="modal-backdrop"><section className="modal ops" role="dialog" aria-modal="true" aria-label="Excluir linha"><form onSubmit={removeLine}>
    <h2>Excluir linha {removal.line.row} das pendências?</h2>
    <p>{removal.line.name || "Produto sem nome"} · {title(removal.book)}</p>
    <p>A linha ficará no histórico como desconsiderada para baixa.</p>
    <label>Motivo da exclusão<select required value={reason} onChange={e=>setReason(e.target.value)}>
      <option value="">Selecione o motivo</option>{["Linha em branco","Anotação incorreta","Produto ignorado por solicitação"].map(v=><option key={v}>{v}</option>)}
    </select></label>
    {removalError && <p role="alert">{removalError}</p>}
    <button className="primary-button" disabled={!reason || removing}>{removing?"Excluindo…":"Confirmar exclusão"}</button>
    <button type="button" className="secondary-button" disabled={removing} onClick={()=>setRemoval(null)}>Cancelar</button>
  </form></section></div>}
  </section>;
}

function Resolution({selection,lots,close,done}:{selection:Selection;lots:Lot[];close:()=>void;done:(s:string)=>void}){
  const reference="lot" in selection?selection.lot:null;
  const task="lot" in selection?selection.task:null;
  const [ids,setIds]=useState<string[]>(reference?[reference.id]:[]);
  const [stock,setStock]=useState("");
  const [name,setName]=useState("");
  const [amount,setAmount]=useState("");
  const [unit,setUnit]=useState("L");
  const [evidence,setEvidence]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const blocker="line" in selection ? lineBlocker(selection.book,selection.line.row) : undefined;
  const needsTotal=!!blocker && /leituras diferentes|quantidade total ausente|unidades diferentes ou incompletas/i.test(blocker);
  const others=reference&&reference.issuer&&reference.code&&(reference.presentation||reference.volume||reference.mass)?lots.filter(l=>l.id!==reference.id && l.issuer===reference.issuer && l.code===reference.code && l.name===reference.name && l.unit===reference.unit && l.presentation===reference.presentation && l.volume===reference.volume && l.mass===reference.mass):[];
  async function save(event:FormEvent){
    event.preventDefault();if(busy)return;setBusy(true);setError("");
    try{
      const p="line" in selection?{kind:"line",request:selection.book.request,row:selection.line.row,stock_id:stock,quantity:amount||null,unit:amount?unit:null,evidence}:{kind:"lots",ids,name:name.trim()||null,size:amount||null,unit,evidence};
      const res=await supabase!.rpc("agrolico_ops_resolve_v1",{p});
      if(res.error)throw res.error;
      if("line" in selection && !res.data?.lines?.[selection.line.row]?.movement_id){
        setError(res.data?.message || "A baixa desta linha continua pendente. Confira o lote e o total aplicado.");
        return;
      }
      done(res.data.message);
    }catch(e){setError(e && typeof e==="object" && "message" in e?String(e.message):String(e));}finally{setBusy(false);}
  }
  return <div className="modal-backdrop"><section className="modal ops" role="dialog" aria-modal="true" aria-label="Resolver pendência"><form onSubmit={save}>
  <h2>{reference?reference.name:"Escolher lote de origem"}</h2>
  {"line" in selection && <p>{selection.line.name} · {selection.line.pending ? number(selection.line.pending.quantity)+" "+(selection.line.pending.unit??"") : selection.line.calculations} · {title(selection.book)}</p>}
  {blocker && !error && <p>{blocker}</p>}
  {reference?<><p>Descrição fiscal: {reference.original || reference.description}</p>{task!=="size" && <label>Nome confirmado<input value={name} onChange={e=>setName(e.target.value)}/></label>}</>:<label>Lote de origem<select required value={stock} onChange={e=>setStock(e.target.value)}><option value="">Escolha a entrada</option>{lots.filter(l=>l.qty>0).map(l=><option key={l.id} value={l.id}>{l.name} · {l.nf?"NF "+l.nf:"Avulso"} · {l.batch || l.expiry || "Sem lote"} · {number(l.qty)} {l.unit}</option>)}</select></label>}
  {(!reference || reference.packaged && task!=="name") && <><label>{reference?"Conteúdo por embalagem":needsTotal?"Confirmar quantidade total aplicada":"Corrigir quantidade aplicada, se necessário"}<input type="number" required={needsTotal} step="any" min="0.000001" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Unidade<select value={unit} onChange={e=>setUnit(e.target.value)}>{(reference?["L","KG"]:["L","KG","UN","GL","BD","BD20","G","ML"]).map(v=><option key={v}>{v}</option>)}</select></label></>}
  {!!others.length && <fieldset><legend>Aplicar também a lotes equivalentes</legend>{others.map(l=><label key={l.id}><input type="checkbox" checked={ids.includes(l.id)} onChange={e=>setIds(e.target.checked?[...ids,l.id]:ids.filter(id=>id!==l.id))}/>NF {l.nf} · {l.batch || l.expiry || l.id.slice(0,8)}</label>)}</fieldset>}
  <label>Evidência da correção<input required value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Ex.: embalagem confirmada no XML da NF"/></label>
  {error && <p role="alert">{error}</p>}<button className="primary-button" disabled={busy||!evidence.trim()||(reference?!name.trim()&&!amount:!stock)}>{busy?"Registrando…":"Aplicar correção"}</button> <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancelar</button>
  </form></section></div>;
}
