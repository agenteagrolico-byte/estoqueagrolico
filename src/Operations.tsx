import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "./lib/supabase";
import { useOpsRead } from "./lib/useOpsRead";
import { FollowUp, ReviewWork } from "./PendingWork";
import { usePendingWork, type PendingWork } from "./lib/pendingWork";

type Lot = { conversion_pending?:boolean; source_type?:string; id: string; name: string; description: string; qty: number; unit: string; liters: number|null; kg: number|null; expiry: string|null; batch: string|null; nf: string|null; original: string|null; issuer: string|null; code: string|null; presentation: string|null; volume: number|null; mass: number|null; identity_status?:string; packaged: boolean; package_measure_units: string[] };
type Amount = {name:string; quantity:number; unit:string; reason?:string};
type Line = {row:number; ignored?:boolean; name:string|null; recipe:string|null; calculations:string|null; posted:Amount|null; pending:Amount|null; lots:{nf:string|null;batch:string|null;quantity:number;unit:string}[]|null};
type Decision={row:string;kind:string;reason:string;at:string;actor:string;change_reason?:string};
type BookTitle = {id:string;operation:string|null;day:string|null;farm:string|null};
type QueueBook = BookTitle & {request:string|null;status:string|null;editable:boolean};
type GalleryEntry = BookTitle & {photo:string};
type Book = QueueBook & GalleryEntry & {blockers:string[]|null;lines:Line[]};
type PendingName={id:string;row:number;name:string;at:string};
type Snapshot = {pre_entry?:{id:string;number:string;names?:PendingName[];blockers:string[]}[];lots:Lot[];books:QueueBook[]};
type Selection = {lot:Lot; task?:"size"|"name"} | {book:Book;line:Line};
const number = (n:number) => n.toLocaleString("pt-BR",{maximumFractionDigits:4});
const pendingSize = (lot:Lot) => lot.package_measure_units?.length > 0 && (lot.conversion_pending ?? (lot.volume == null && lot.mass == null && lot.qty > 0));
const lineBlocker = (book:Book,row:number) => book.blockers?.find(message=>new RegExp("^Linha "+row+"(?:\\D|$)").test(message));
const title = (b:BookTitle) => [b.operation || "Caderno de campo",b.day?.split("-").reverse().join("/"),b.farm].filter(Boolean).join(" · ");
const demoData:Snapshot={books:[],lots:[]};

export default function Operations({writable,demo,revision,onInvoice}:{onInvoice:(id:string)=>void;writable:boolean;demo:boolean;revision:number}) {
  const [notice,setNotice]=useState("");
  const [tab,setTab]=useState("Pendências");
  const [openBooks,setOpenBooks]=useState<string[]>([]);
  const [selection,setSelection]=useState<Selection|null>(null);
  const [removal,setRemoval]=useState<{book:Book;line:Line}|null>(null);
  const [reason,setReason]=useState("");
  const [removing,setRemoving]=useState(false);
  const [removalError,setRemovalError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [review,setReview]=useState<{item:PendingWork;reprocess?:boolean}|null>(null);
  const inQueue=tab==="Pendências";
  const followUps=usePendingWork(demo,revision,refresh,inQueue);
  const queue=useOpsRead<Snapshot>("agrolico_ops_queue_v1",{},revision+refresh,inQueue&&!demo);
  const data=demo?demoData:queue.data;
  const error=queue.error;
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
  const bookTracking=new Map(followUps.rows.filter(w=>w.subject==="book").map(w=>[w.id,w]));
  const nfTracking=followUps.rows.filter(w=>w.subject!=="book");
  const waitingBooks=books.filter(b=>b.status==="awaiting_confirmation");
  function bookFollowUp(b:QueueBook) {
    const item=b.request && bookTracking.get(b.request);
    if(!item)return null;
    return <FollowUp item={item} onReview={writable?()=>setReview({item}):undefined}/>;
  }

  function lotRow(l:Lot,task?:"size"|"name"){
    return <div className="ops-row" key={l.id}><div><strong>{l.name}</strong><small>{[l.nf && "NF "+l.nf,l.batch && "Lote "+l.batch,l.expiry && "Validade "+l.expiry.split("-").reverse().join("/")].filter(Boolean).join(" · ") || "Cadastro avulso"}</small>
    <span>{number(l.qty)} {l.unit}{l.volume ? " · "+number(l.volume)+" L por embalagem" : l.mass ? " · "+number(l.mass)+" kg por embalagem" : ""}</span></div>
    {writable && (l.nf || task==="size" && l.source_type==="AVULSO") && <button className="secondary-button" onClick={()=>setSelection({lot:l,task})}>{task==="name"?"Corrigir nome":task==="size"?"Informar conteúdo":"Revisar cadastro"}</button>}</div>;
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
  function bookDetails(b:QueueBook){
    const open=openBooks.includes(b.id);
    return <div key={b.id}><button type="button" className="secondary-button" aria-expanded={open}
      onClick={()=>setOpenBooks(ids=>ids.includes(b.id)?ids.filter(id=>id!==b.id):[...ids,b.id])}>
      {b.editable?"Conferir linhas e foto":title(b)}</button>
      {open && <>{!b.editable && bookFollowUp(b)}
        <BookLines book={b} revision={revision+refresh}>{detail=><div className="notebook-review"><NotebookPhoto book={detail}/><div>
          {detail.lines.filter(l=>!l.ignored && (!detail.editable || !l.posted)).map(l=>bookRow(detail,l))}
          {(!detail.editable || !detail.lines.length) && detail.blockers?.map((msg,i)=><small key={i}>{msg}</small>)}
        </div></div>}</BookLines>
        {!b.editable && writable && b.request && bookTracking.has(b.request) && <button className="secondary-button" onClick={()=>setReview({item:bookTracking.get(b.request!)!,reprocess:true})}>Reavaliar este caderno</button>}
      </>}
    </div>;
  }
  return <section className="panel ops"><nav aria-label="Operações do estoque">{["Pendências","Cadernos"].map(t=><button key={t} className={t===tab?"primary-button":"secondary-button"} aria-pressed={t===tab} onClick={()=>{setTab(t);setNotice("");}}>{t}</button>)}</nav>
  {error && <p role="alert">{error} <button onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</button></p>}{notice && <p role="status">{notice}</p>}
  {inQueue && followUps.error && <p role="alert">Falha ao carregar acompanhamentos. {followUps.error} <button onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</button></p>}
  {inQueue && !data && !error && <p>Carregando operações…</p>}
  {data && tab==="Pendências" && <div className="work-queue">
    <h2>O que precisa de atenção?</h2>
    {!writable && <p>Seu acesso permite consultar as pendências. Um operador pode resolvê-las.</p>}
    {nfTracking.map(item=><section key={item.id}>
      <h3>{item.subject==="invite"?"Convite de estoque":"Cadastro em aberto"} · NF {item.label||"sem número"}</h3>
      <FollowUp item={item} onReview={writable && item.subject==="nf"?()=>setReview({item}):undefined}/>
    </section>)}
    {!!data.pre_entry?.length && <details><summary>Notas pendentes antes da entrada ({data.pre_entry.length})</summary>{data.pre_entry.map(n=><div className="ops-row" key={n.id}><div><strong>NF {n.number || "sem número"}</strong>{n.names?.map(item=><PendingNameForm key={item.id+item.at} item={item} document={n.id} writable={writable} done={()=>{setNotice("Nome confirmado no item fiscal.");setRefresh(v=>v+1);}}/>)}{n.blockers.map((s,i)=><small key={i}>{s}</small>)}</div><button className="secondary-button" onClick={()=>onInvoice(n.id)}>Abrir nota na Central Fiscal</button></div>)}</details>}
    {waitingBooks.map(b=><section key={b.id}><h3>Confirmar baixa · {title(b)}</h3>{bookFollowUp(b)}</section>)}
    {books.filter(b=>b.status==="blocked" && b.editable).map(b=><section key={b.id}>
      <h3>Completar a baixa · {title(b)}</h3>
      {bookFollowUp(b)}
      {bookDetails(b)}
    </section>)}
    {books.some(b=>b.status==="blocked" && !b.editable) && <details><summary>Revisar cadernos antigos ({books.filter(b=>b.status==="blocked" && !b.editable).length})</summary>
      <p>Abra um caderno e confira as anotações antes de autorizar a baixa dos produtos encontrados.</p>
      {books.filter(b=>b.status==="blocked" && !b.editable).map(bookDetails)}</details>}
    {lots.some(l=>l.identity_status==="needs_confirmation") && <details><summary>Confirmar nomes de produtos ({lots.filter(l=>l.identity_status==="needs_confirmation").length})</summary>
      <p>Compare a descrição fiscal com o nome do produto e registre a grafia correta.</p>{lots.filter(l=>l.identity_status==="needs_confirmation").map(l=>lotRow(l,"name"))}</details>}
    {lots.some(pendingSize) && <details><summary>Informar conteúdo das embalagens ({lots.filter(pendingSize).length})</summary>
      <p>Informe o conteúdo por embalagem conforme a apresentação do item na nota fiscal.</p>{lots.filter(pendingSize).map(l=>lotRow(l,"size"))}</details>}
    {followUps.loaded && !data.pre_entry?.length && !nfTracking.length && !waitingBooks.length && !books.some(b=>b.status==="blocked") && !lots.some(l=>pendingSize(l)||l.identity_status==="needs_confirmation") && !followUps.error && <p>Nenhuma pendência de caderno ou cadastro.</p>}
  </div>}
  {tab==="Cadernos" && <Gallery demo={demo} revision={revision+refresh}/>}
  {selection && data && <Resolution selection={selection} close={()=>setSelection(null)} done={s=>{setSelection(null);setNotice(s);setRefresh(v=>v+1);}}/>}
  {review && <ReviewWork item={review.item} reprocess={review.reprocess} close={()=>setReview(null)} done={s=>{setReview(null);setNotice(s);setRefresh(v=>v+1);}}/>}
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

function ReadError({error,retry}:{error:string;retry:()=>void}){
  return <p role="alert">{error} <button onClick={retry}>Tentar novamente</button></p>;
}
function BookLines({book,revision,children}:{book:QueueBook;revision:number;children:(b:Book)=>React.ReactNode}){
  const {data,error,retry}=useOpsRead<Book>("agrolico_ops_book_detail_v1",{p_id:book.id,p_history:false},revision);
  return error?<ReadError error={error} retry={retry}/>:data?<>{children(data)}</>:<p>Carregando linhas…</p>;
}
function BookHistory({book}:{book:GalleryEntry}){
  const {data,error,retry}=useOpsRead<{decisions:Decision[];followup:PendingWork|null}>("agrolico_ops_book_detail_v1",{p_id:book.id,p_history:true},0);
  if(error)return <ReadError error={error} retry={retry}/>;
  if(!data)return <p>Carregando histórico…</p>;
  return <>{data.followup && <FollowUp item={data.followup}/>}
    {data.decisions.map((d,i)=><div key={i} className="ops-row"><div><strong>Linha {d.row} · {d.kind==="ignore_line"?"Desconsiderada para baixa":"Conciliação de lote"}</strong><span>{d.reason}</span>{d.change_reason && <span>Troca de produto · {d.change_reason}</span>}<small>{d.actor} · {new Date(d.at).toLocaleString("pt-BR")}</small></div></div>)}
    {!data.followup && !data.decisions.length && <p>Nenhuma decisão registrada neste caderno.</p>}</>;
}
function GalleryBook({book}:{book:GalleryEntry}){
  const [open,setOpen]=useState(false);
  return <figure><figcaption>{title(book)}</figcaption><NotebookPhoto book={book}/>
    <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Histórico de decisões</summary>
      {open && <BookHistory book={book}/>}</details></figure>;
}
function Gallery({demo,revision}:{demo:boolean;revision:number}){
  const [query,setQuery]=useState("");
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(1);
  const size=8;
  useEffect(()=>{const timer=setTimeout(()=>{setSearch(query.trim());setPage(1);},200);return ()=>clearTimeout(timer);},[query]);
  const {data,error,retry}=useOpsRead<{books:GalleryEntry[];total:number}>("agrolico_ops_book_page_v1",{p_search:search,p_page:page,p_size:size},revision,!demo);
  const result=demo?{books:[],total:0}:data;
  return <><input aria-label="Pesquisar cadernos" placeholder="Operação, data ou propriedade" value={query} onChange={e=>setQuery(e.target.value)}/>
    {error?<ReadError error={error} retry={retry}/>:!result?<p>Carregando cadernos…</p>:<>
      <div className="notebook-gallery">{result.books.map(b=><GalleryBook key={b.id} book={b}/>)}</div>
      {!result.total && <p>Nenhum caderno encontrado.</p>}
      {(result.total>size || page>1) && <nav aria-label="Páginas dos cadernos" className="pagination">
        <span>Página {page} de {Math.max(1,Math.ceil(result.total/size))} · {result.total} cadernos</span><div>
        <button disabled={page===1} onClick={()=>setPage(n=>n-1)}>Anterior</button>
        <button disabled={page*size>=result.total} onClick={()=>setPage(n=>n+1)}>Próxima</button></div></nav>}
    </>}</>;
}

function PendingNameForm({item,document,writable,done}:{item:PendingName;document:string;writable:boolean;done:()=>void}){
  const [name,setName]=useState(item.name);
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function save(e:FormEvent){
    e.preventDefault();if(busy)return;
    setBusy(true);setError("");
    try {
      const res=await supabase!.rpc("agrolico_ops_resolve_v1",{p:{kind:"pre_entry_name",document_id:document,item_id:item.id,expected_at:item.at,name:name.trim(),evidence:reason.trim()}});
      if(res.error)throw new Error(res.error.message);
      done();
    } catch(e){setError(String(e));}finally{setBusy(false);}
  }
  return <details><summary>Conferir nome do item {item.row} · {item.name}</summary>{writable && <form onSubmit={save}>
    <label>Nome confirmado<input required value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>Evidência da grafia<input required value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <button disabled={busy || !name.trim() || !reason.trim()}>Confirmar nome</button>{error && <p role="alert">{error}</p>}
  </form>}</details>;
}

function NotebookPhoto({book}:{book:GalleryEntry}){
  const container=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(false);
  const [url,setUrl]=useState("");
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!container.current)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}
    },{rootMargin:"200px"});
    observer.observe(container.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!visible || !book.photo)return;
    let live=true;
    let objectUrl="";
    setFailed(false);
    setUrl("");
    async function load(){
      const {data,error}=await supabase!.storage.from("agrolico-cadernos").download(book.photo);
      if(!live)return;
      if(error || !data){setFailed(true);return;}
      objectUrl=URL.createObjectURL(data);
      setUrl(objectUrl);
    }
    void load().catch(()=>{if(live)setFailed(true);});
    return ()=>{live=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[visible,book.photo,attempt]);
  return <div ref={container} className="notebook-photo">
    {!book.photo ? <p>Foto original indisponível.</p> : failed ? <p>Não foi possível abrir a foto. <button onClick={()=>setAttempt(n=>n+1)}>Tentar novamente</button></p>
      : url ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Ampliar foto de ${title(book)}`}><img src={url} alt={`Foto original de ${title(book)}`} onError={()=>setFailed(true)}/></a>
      : <p>Carregando foto…</p>}
  </div>;
}

function Resolution({selection,close,done}:{selection:Selection;close:()=>void;done:(s:string)=>void}){
  const reference="lot" in selection?selection.lot:null;
  const task="lot" in selection?selection.task:null;
  const [ids,setIds]=useState<string[]>(reference?[reference.id]:[]);
  const [stock,setStock]=useState("");
  const [name,setName]=useState("");
  const [amount,setAmount]=useState("");
  const measureUnits=reference ? reference.package_measure_units ?? [] : ["L","KG","UN","GL","BD","BD20","G","ML"];
  const [unit,setUnit]=useState(reference?.mass && measureUnits.includes("KG") ? "KG" : measureUnits[0] ?? "");
  const [changeProduct,setChangeProduct]=useState(false);
  const [changeReason,setChangeReason]=useState("");
  const equivalents=useOpsRead<Lot[]>("agrolico_ops_equivalent_lots_v1",{p_id:reference?.id},0,Boolean(reference?.issuer && reference.code && (reference.presentation || reference.volume || reference.mass)));
  const lots=equivalents.data??[];
  const [choices,setChoices]=useState<(Lot & {same_product:boolean;recipe_match:boolean})[]>([]);
  const [optionsError,setOptionsError]=useState("");
  const [retryOptions,setRetryOptions]=useState(0);
  const request="book" in selection ? selection.book.request : null;
  const row="line" in selection ? selection.line.row : null;
  const desiredUnit=amount ? unit : null;
  useEffect(()=>{
    if(!request || row===null)return;
    let active=true;
    setChoices([]);setOptionsError("");
    void (async()=>{
      try {
        const res=await supabase!.rpc("agrolico_ops_line_choices_v1",{p_request:request,p_row:row,p_unit:desiredUnit,p_change_product:changeProduct});
        if(res.error)throw new Error(res.error.message);
        if(active)setChoices(res.data);
      }catch(e){if(active)setOptionsError(String(e));}
    })();
    return ()=>{active=false;};
  },[request,row,desiredUnit,retryOptions,changeProduct]);
  const options=choices.filter(c=>changeProduct?!c.same_product:c.same_product);
  const chosen=options.find(c=>c.id===stock);
  const [evidence,setEvidence]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const blocker="line" in selection ? lineBlocker(selection.book,selection.line.row) : undefined;
  const needsTotal=!!blocker && /leituras diferentes|quantidade total ausente|unidades diferentes ou incompletas/i.test(blocker);
  const sizing = task==="size" || Boolean(amount);
  const others=reference&&reference.issuer&&reference.code&&(reference.presentation||reference.volume||reference.mass)?lots.filter(l=>l.id!==reference.id && l.issuer===reference.issuer && l.code===reference.code && l.name===reference.name && l.unit===reference.unit && l.presentation===reference.presentation && l.volume===reference.volume && l.mass===reference.mass
    && (!sizing || l.package_measure_units?.includes(unit))):[];
  const selectedIds=reference ? [reference.id,...others.filter(l=>ids.includes(l.id)).map(l=>l.id)] : [];
  function changeMeasure(value:string,dimension:string){
    setAmount(value);setUnit(dimension);
    if(reference && (task==="size" || value)) {
      setIds(current=>current.filter(id=>id===reference.id || lots.some(l=>l.id===id && l.package_measure_units?.includes(dimension))));
    }
  }
  async function save(event:FormEvent){
    event.preventDefault();if(busy)return;setBusy(true);setError("");
    try{
      const p="line" in selection?{kind:"line",request:selection.book.request,row:selection.line.row,stock_id:stock,product_change_to:changeProduct?stock:null,product_change_reason:changeProduct?changeReason.trim():null,quantity:amount||null,unit:amount?unit:null,evidence}:reference?.source_type==="AVULSO"?{kind:"standalone_size",stock_id:reference.id,size:amount,unit,evidence}:{kind:"lots",ids:selectedIds,name:name.trim()||null,size:amount||null,unit,evidence};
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
  {reference?<><p>Descrição fiscal: {reference.original || reference.description}</p>{task!=="size" && <label>Nome confirmado<input value={name} onChange={e=>setName(e.target.value)}/></label>}</>:<><label><input type="checkbox" checked={changeProduct} onChange={e=>{setChangeProduct(e.target.checked);setStock("");setChangeReason("");}}/>Corrigir o produto informado no caderno</label>{changeProduct && <label>Justificativa da troca de produto<input required value={changeReason} onChange={e=>setChangeReason(e.target.value)}/></label>}{optionsError && <p role="alert">{optionsError} <button type="button" onClick={()=>setRetryOptions(v=>v+1)}>Tentar novamente</button></p>}<label>Lote de origem<select required value={stock} onChange={e=>setStock(e.target.value)}><option value="">Escolha a entrada</option>{options.map(c=>{const l=c;return <option key={l.id} value={l.id}>{l.name} · {l.nf?"NF "+l.nf:"Avulso"} · {l.batch || l.expiry || "Sem lote"} · {number(l.qty)} {l.unit}{c.recipe_match?" · Receituário correspondente":""}</option>})}</select></label>{!optionsError && !options.length && <small>Nenhum lote compatível disponível para esta seleção.</small>}</>}
  {(!reference || measureUnits.length>0 && task!=="name") && <><label>{reference?"Conteúdo por embalagem":needsTotal?"Confirmar quantidade total aplicada":"Corrigir quantidade aplicada, se necessário"}<input type="number" required={needsTotal || task==="size"} step={reference?"0.0001":"any"} min={reference?"0.0001":"0.000001"} value={amount} onChange={e=>changeMeasure(e.target.value,unit)}/></label><label>Unidade<select value={unit} onChange={e=>changeMeasure(amount,e.target.value)}>{measureUnits.map(v=><option key={v}>{v}</option>)}</select></label></>}
  {equivalents.error && <ReadError error={equivalents.error} retry={equivalents.retry}/>}
  {!!others.length && <fieldset><legend>Aplicar também a lotes equivalentes</legend>{others.map(l=><label key={l.id}><input type="checkbox" checked={ids.includes(l.id)} onChange={e=>setIds(e.target.checked?[...ids,l.id]:ids.filter(id=>id!==l.id))}/>NF {l.nf} · {l.batch || l.expiry || l.id.slice(0,8)}</label>)}</fieldset>}
  <label>Evidência da correção<input required value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Ex.: embalagem confirmada no XML da NF"/></label>
  {error && <p role="alert">{error}</p>}<button className="primary-button" disabled={busy||!evidence.trim()||(reference?!name.trim()&&!amount:!chosen || changeProduct && !changeReason.trim())}>{busy?"Registrando…":"Aplicar correção"}</button> <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancelar</button>
  </form></section></div>;
}
