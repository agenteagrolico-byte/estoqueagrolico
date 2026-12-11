import { downloadDocument } from "./lib/download-document";
import { UnitChangeDialog } from "./UnitChangeDialog";
import {
  adjustmentPackage, adjustmentPreview, pendingOperation, releaseOperation, retainOperation,
  type Direction, type InventoryOperation,
} from "./lib/inventory-operation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDollarSign,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Minus,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UploadCloud,
  X,
} from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import {
  clearStoredSession,
  getRememberSessionPreference,
  hasSupabaseConfig,
  setRememberSessionPreference,
  supabase,
} from "./lib/supabase";
import {
  attachDemoDocuments,
  getDemoDashboard,
  getDemoDocuments,
  getDemoMovements,
  mutateDemo,
} from "./lib/demo";
import type {
  AppUser,
  DashboardData,
  InventoryDocument,
  InventorySortKey,
  ItemForm,
  Movement,
  StockItem,
  StockStatus,
  View,
} from "./types";
import Operations from "./Operations";
import InvoiceCenter from "./InvoiceCenter";
import {
  exportInventoryPdf,
  exportInventoryXlsx,
} from "./lib/inventory-export";
import {
  EXPIRED_SESSION_MESSAGE,
  isExpiredAuthError,
  SESSION_EXPIRED_EVENT,
  withAuthTimeout,
} from "./lib/auth-errors";

const emptyForm: ItemForm = {
  description: "",
  quantity: "",
  unit: "UN",
  batch_number: "",
  expires_on: "",
  unit_price: "",
  sale_unit_price: "",
  minimum_quantity: "0",
  location: "",
  notes: "",
  reason: "",
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const date = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
});
const dateTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const statusLabels: Record<StockStatus, string> = {
  ok: "Em dia",
  low: "Estoque baixo",
  expiring: "Vence em breve",
  expired: "Vencido",
  out_of_stock: "Sem saldo",
  archived: "Arquivado",
};

function App() {
  const demoMode =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("demo") === "1";
  const [session, setSession] = useState<Session | null>(null);
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState("");
  const [loadError, setLoadError] = useState("");
  const expiringSession = useRef(false);

  const expireSession = useCallback(async () => {
    if (expiringSession.current) return;
    expiringSession.current = true;
    setAppUser(null);
    setSession(null);
    setAuthError(EXPIRED_SESSION_MESSAGE);
    setChecking(false);
    await supabase?.auth.signOut({ scope: "local" });
  }, []);

  useEffect(() => {
    if (demoMode) {
      setChecking(false);
      return;
    }
    if (!supabase) {
      setChecking(false);
      return;
    }
    let active = true;
    void withAuthTimeout(supabase.auth.getSession())
      .then(({ data, error }) => {
        if (!active) return;
        if (error && isExpiredAuthError(error)) {
          void expireSession();
          return;
        }
        if (error) {
          setLoadError(error.message);
        } else {
          setSession(data.session);
          setLoadError("");
        }
        setChecking(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "Falha ao verificar a sessão.");
        setChecking(false);
      });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        expiringSession.current = false;
        setAuthError("");
        setLoadError("");
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [demoMode, expireSession]);

  useEffect(() => {
    if (demoMode) return;
    const handleExpiredSession = () => void expireSession();
    window.addEventListener(SESSION_EXPIRED_EVENT, handleExpiredSession);
    return () =>
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleExpiredSession);
  }, [demoMode, expireSession]);

  const sessionUserId = session?.user.id;
  useEffect(() => {
    if (!sessionUserId || !supabase) {
      setAppUser(null);
      return;
    }
    setChecking(true);
    let active = true;
    void withAuthTimeout(supabase.rpc("agrolico_inventory_me_v1"))
      .then(({ data, error }) => {
        if (!active) return;
        if (error && isExpiredAuthError(error)) {
          void expireSession();
          return;
        }
        if (error) setLoadError(error.message);
        else {
          setLoadError("");
          setAppUser(data as AppUser | null);
        }
        setChecking(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "Falha ao consultar o acesso ao estoque.");
        setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [expireSession, sessionUserId]);

  if (demoMode)
    return (
      <InventoryApp
        user={{
          user_id: "demo",
          email: "demo@agrolico.local",
          display_name: "Cliente AgroLico",
          role: "manager",
        }}
        onLogout={() => window.location.assign("/")}
        demoMode
      />
    );
  if (!hasSupabaseConfig) return <ConfigurationScreen />;
  if (checking) return <Splash />;
  if (loadError)
    return (
      <LoadError
        detail={loadError}
        onRetry={() => window.location.reload()}
        onReset={() => {
          clearStoredSession();
          window.location.reload();
        }}
      />
    );
  if (!session) return <Login onError={setAuthError} error={authError} />;
  if (!appUser)
    return (
      <NoAccess
        email={session.user.email ?? ""}
        onLogout={() => supabase?.auth.signOut()}
        error={authError}
      />
    );
  return (
    <InventoryApp user={appUser} onLogout={() => supabase?.auth.signOut()} />
  );
}

function Splash() {
  return (
    <div className="splash">
      <img src="/logoagrolico.jpg" alt="AgroLico" />
      <LoaderCircle className="spin" />
      <span>Preparando seu estoque</span>
    </div>
  );
}

function LoadError({
  detail,
  onRetry,
  onReset,
}: {
  detail: string;
  onRetry: () => void;
  onReset: () => void;
}) {
  return (
    <main className="center-page">
      <section className="setup-card" role="alert">
        <AlertTriangle size={38} />
        <p className="eyebrow">Falha ao carregar</p>
        <h1>Não foi possível preparar seu estoque</h1>
        <p>A verificação de acesso falhou ou demorou demais. Tente novamente; se continuar, entre de novo.</p>
        <p className="muted">Detalhe: {detail}</p>
        <button className="primary-button" onClick={onRetry}>Tentar novamente</button>
        <button className="secondary-button" onClick={onReset}>Entrar novamente</button>
      </section>
    </main>
  );
}

function ConfigurationScreen() {
  return (
    <main className="center-page">
      <section className="setup-card">
        <div className="brand-lockup">
          <img src="/logoagrolico.jpg" alt="AgroLico" />
          <span>Estoque</span>
        </div>
        <p className="eyebrow">Configuração inicial</p>
        <h1>Conecte o painel ao Supabase</h1>
        <p>
          Crie <code>.env.local</code> a partir de <code>.env.example</code> e
          informe apenas a URL e a chave pública do projeto.
        </p>
        <div className="code-block">
          VITE_SUPABASE_URL=...
          <br />
          VITE_SUPABASE_ANON_KEY=...
        </div>
      </section>
    </main>
  );
}

function Login({
  onError,
  error,
}: {
  onError: (message: string) => void;
  error: string;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberSession, setRememberSession] = useState(
    getRememberSessionPreference,
  );
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    onError("");
    setRememberSessionPreference(rememberSession);
    try {
      const { error: loginError } = await withAuthTimeout(
        supabase!.auth.signInWithPassword({ email, password }),
      );
      if (loginError) onError("E-mail ou senha não conferem. Tente novamente.");
    } catch {
      onError("Não foi possível concluir o acesso. Recarregue a página e tente novamente.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-story" aria-hidden="true">
        <div className="story-mark">Gestão conectada ao campo</div>
        <div>
          <p>DO RECEBIMENTO À SAÍDA</p>
          <h1>
            Seu estoque,
            <br />
            <em>sem pontos cegos.</em>
          </h1>
        </div>
        <div className="field-lines">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </section>
      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <div className="brand-lockup">
            <img src="/logoagrolico.jpg" alt="AgroLico" />
            <span>Estoque</span>
          </div>
          <div>
            <p className="eyebrow">Acesso seguro</p>
            <h2>Bem-vindo de volta</h2>
            <p>Entre com o usuário autorizado no Supabase.</p>
          </div>
          <label>
            E-mail
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@agrolico.com.br"
              autoComplete="email"
            />
          </label>
          <label>
            Senha
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Sua senha"
              autoComplete="current-password"
            />
          </label>
          <label className="remember-session">
            <input
              type="checkbox"
              checked={rememberSession}
              onChange={(e) => setRememberSession(e.target.checked)}
            />
            <span>
              <strong>Manter sempre conectado</strong>
              <small>Não pedir login novamente neste dispositivo</small>
            </span>
          </label>
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={17} />
              {error}
            </div>
          )}
          <button className="primary-button wide" disabled={loading}>
            {loading ? (
              <LoaderCircle className="spin" size={18} />
            ) : (
              "Entrar no painel"
            )}
            <ArrowRight size={18} />
          </button>
          <small>O acesso e todas as alterações são registrados.</small>
        </form>
      </section>
    </main>
  );
}

function NoAccess({
  email,
  onLogout,
  error,
}: {
  email: string;
  onLogout: () => void;
  error: string;
}) {
  return (
    <main className="center-page">
      <section className="setup-card">
        <ShieldCheck size={38} />
        <p className="eyebrow">Acesso pendente</p>
        <h1>Usuário ainda não autorizado</h1>
        <p>
          <strong>{email}</strong> existe no Supabase Auth, mas não está na
          equipe do estoque.
        </p>
        {error && <p className="muted">Detalhe: {error}</p>}
        <button className="secondary-button" onClick={onLogout}>
          Sair
        </button>
      </section>
    </main>
  );
}

function InventoryApp({
  user,
  onLogout,
  demoMode = false,
}: {
  user: AppUser;
  onLogout: () => void;
  demoMode?: boolean;
}) {
  const [view, setView] = useState<View>("overview");
  const [data, setData] = useState<DashboardData | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<InventorySortKey>("status");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [modal, setModal] = useState<"create" | "edit" | "adjust" | null>(null);
  const [selected, setSelected] = useState<StockItem | null>(null);
  const [inspect, setInspect] = useState<StockItem | null>(null);
  const [reviewInvoice, setReviewInvoice] = useState<string | null>(null);
  const [invoiceItem, setInvoiceItem] = useState<StockItem | null>(null);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [toast, setToast] = useState("");

  const [revision, setRevision] = useState(0);
  const load = useCallback(() => setRevision(value => value + 1), []);
  const needsInventory = view === "overview" || view === "inventory";
  const needsMovements = view === "overview";
  useEffect(() => {
    if (!needsInventory) return;
    let current = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const result = demoMode
          ? { data: getDemoDashboard(search, status, page, 12, sortBy, sortDirection), error: null }
          : await supabase!.rpc("agrolico_inventory_dashboard_v2", { p_search: search, p_status: status, p_page: page, p_page_size: 12, p_sort_by: sortBy, p_sort_direction: sortDirection });
        if (current && result.error) setToast(result.error.message);
        else if (current) setData(result.data as DashboardData);
      } finally { if (current) setLoading(false); }
    }, 220);
    return () => { current = false; clearTimeout(timer); };
  }, [needsInventory, demoMode, search, status, page, sortBy, sortDirection, revision]);
  useEffect(() => {
    if (!needsMovements) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = demoMode
        ? {data: getDemoMovements(search).slice(0,6), error: null}
        : await supabase!.rpc("agrolico_inventory_movements_v1", {p_search: search, p_limit: 6});
      if (current && result.error) setToast(result.error.message);
      else if (current) setMovements(result.data ?? []);
    }, 220);
    return () => { current = false; clearTimeout(timer); };
  }, [needsMovements, demoMode, search, revision]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const canWrite = user.role !== "viewer";
  const openEdit = (item: StockItem) => {
    if (!canWrite) { setInspect(item); return; }
    setSelected(item);
    setModal("edit");
  };
  const openAdjust = (item: StockItem) => {
    setSelected(item);
    setModal("adjust");
  };
  const openInvoices = (item: StockItem) => setInvoiceItem(item);
  const changeSort = (key: InventorySortKey) => {
    setPage(1);
    if (key === sortBy) setSortDirection((value) => (value === "asc" ? "desc" : "asc"));
    else {
      setSortBy(key);
      setSortDirection("asc");
    }
  };
  async function archive(item: StockItem) {
    if (item.quantity !== 0) {
      setToast("Zere o saldo antes de arquivar o item.");
      return;
    }
    if (demoMode) {
      const result = mutateDemo({
        action: "archive",
        stock_item_id: item.stock_item_id,
        reason: "Arquivado pelo painel",
      });
      if (!result.success)
        setToast(result.message ?? "Não foi possível arquivar.");
      else {
        setToast("Item arquivado na demonstração.");
        load();
      }
      return;
    }
    const { error } = await supabase!.rpc("agrolico_inventory_mutate_v1", {
      p: {
        action: "archive",
        stock_item_id: item.stock_item_id,
        reason: "Arquivado pelo painel",
      },
    });
    if (error) setToast(error.message);
    else {
      setToast("Item arquivado com rastreabilidade.");
      load();
    }
  }

  async function exportCompleteInventory(format: "xlsx" | "pdf") {
    setExporting(format);
    try {
      let complete: DashboardData;
      if (demoMode) {
        complete = getDemoDashboard("", "active", 1, 100, sortBy, sortDirection);
      } else {
        const first = await supabase!.rpc("agrolico_inventory_dashboard_v2", {
          p_search: "",
          p_status: "active",
          p_page: 1,
          p_page_size: 100,
          p_sort_by: sortBy,
          p_sort_direction: sortDirection,
        });
        if (first.error) throw first.error;
        complete = first.data as DashboardData;
        if (complete.page_count > 1) {
          const remaining = await Promise.all(
            Array.from({ length: complete.page_count - 1 }, (_, index) =>
              supabase!.rpc("agrolico_inventory_dashboard_v2", {
                p_search: "",
                p_status: "active",
                p_page: index + 2,
                p_page_size: 100,
                p_sort_by: sortBy,
                p_sort_direction: sortDirection,
              }),
            ),
          );
          const failed = remaining.find((result) => result.error);
          if (failed?.error) throw failed.error;
          complete = {
            ...complete,
            items: [
              complete.items,
              ...remaining.map(
                (result) => (result.data as DashboardData).items,
              ),
            ].flat(),
          };
        }
      }
      const payload = {
        items: complete.items,
        summary: complete.summary,
        generatedBy: user.display_name,
      };
      if (format === "xlsx") await exportInventoryXlsx(payload);
      else await exportInventoryPdf(payload);
      setToast(`Estoque completo exportado em ${format.toUpperCase()}.`);
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "Não foi possível gerar o arquivo.",
      );
    } finally {
      setExporting(null);
    }
  }

  const title =
    view === "operations" ? "Operações" : view === "overview"
      ? "Visão geral"
      : view === "inventory"
        ? "Estoque"
        : view === "invoices"
          ? "Notas fiscais"
          : view === "movements"
            ? "Movimentações"
            : "Acesso e segurança";
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img src="/logoagrolico.jpg" alt="AgroLico" />
          <div>
            <strong>AGROLICO</strong>
            <span>Gestão de estoque</span>
          </div>
        </div>
        <nav aria-label="Navegação principal">
          <NavButton active={view === "operations"} icon={<ClipboardList />} label="Operações" onClick={() => setView("operations")} />
          <NavButton
            active={view === "overview"}
            icon={<LayoutDashboard />}
            label="Visão geral"
            onClick={() => setView("overview")}
          />
          <NavButton
            active={view === "inventory"}
            icon={<Boxes />}
            label="Estoque"
            count={data?.total}
            onClick={() => setView("inventory")}
          />
          <NavButton
            active={view === "invoices"}
            icon={<FileText />}
            label="Notas fiscais"
            onClick={() => setView("invoices")}
          />
          <NavButton
            active={view === "movements"}
            icon={<ClipboardList />}
            label="Movimentações"
            onClick={() => setView("movements")}
          />
          <NavButton
            active={view === "access"}
            icon={<ShieldCheck />}
            label="Acesso"
            onClick={() => setView("access")}
          />
        </nav>
        <div className="sidebar-foot">
          <div className="user-avatar">
            {user.display_name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <strong>{user.display_name}</strong>
            <span>{roleLabel(user.role)}</span>
          </div>
          <button onClick={onLogout} aria-label="Sair">
            <LogOut />
          </button>
        </div>
      </aside>
      <main id="conteudo" className="main-content">
        {demoMode && (
          <div className="demo-ribbon">
            MODO DEMONSTRAÇÃO · nenhuma alteração será gravada no Supabase
          </div>
        )}
        <header className="topbar">
          <div className="mobile-brand" aria-label="AgroLico">
            <img src="/logoagrolico.jpg" alt="" />
            <strong>AGROLICO</strong>
          </div>
          <div>
            <p className="breadcrumb">GESTÃO / {title.toUpperCase()}</p>
            <h1>{title}</h1>
          </div>
          <div className="top-actions">
            <button
              className="icon-button"
              onClick={load}
              aria-label="Atualizar"
            >
              <RefreshCw className={loading ? "spin" : ""} />
            </button>
            {canWrite && view !== "operations" && view !== "invoices" && view !== "access" && (
              <button
                className="primary-button"
                onClick={() => {
                  setSelected(null);
                  setModal("create");
                }}
              >
                <Plus />
                Novo item
              </button>
            )}
          </div>
        </header>

        {view !== "operations" && view !== "access" && view !== "invoices" && (
          <div className="search-row">
            <div className="search-box">
              <Search />
              <input
                aria-label={
                  view === "movements"
                    ? "Buscar nas movimentações"
                    : "Buscar no estoque"
                }
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={
                  view === "movements"
                    ? "Buscar produto, responsável, lote, NF ou motivo..."
                    : "Buscar produto, lote ou local..."
                }
              />
              {search && (
                <button aria-label="Limpar busca" onClick={() => setSearch("")}>
                  <X />
                </button>
              )}
            </div>
            {view !== "movements" && (
              <label className="filter-select">
                <SlidersHorizontal />
                <select
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="active">Itens ativos</option>
                  <option value="unpriced">Custo ou venda a informar</option>
                  <option value="all">Todos</option>
                  <option value="conversion_pending">Conversão pendente</option>
                  <option value="low">Estoque baixo</option>
                  <option value="expiring">Vencendo</option>
                  <option value="expired">Vencidos</option>
                  <option value="out_of_stock">Sem saldo</option>
                  <option value="archived">Arquivados</option>
                </select>
              </label>
            )}
          </div>
        )}

        {needsInventory && loading && !data ? (
          <ContentSkeleton />
        ) : (
          <>
            {view === "overview" && data && (
              <Overview key={revision} demo={demoMode}
                data={data}
                movements={movements}
                onNavigate={setView}
                onEdit={openEdit}
              />
            )}
            {view === "inventory" && data && (
              <InventoryTable
                data={data}
                page={page}
                onPage={setPage}
                canWrite={canWrite}
                onEdit={openEdit}
                onAdjust={openAdjust}
                onInvoices={openInvoices}
                onArchive={archive}
                onExport={exportCompleteInventory}
                exporting={exporting}
                sortBy={sortBy}
                sortDirection={sortDirection}
                onSort={changeSort}
              />
            )}
            {view === "operations" && <Operations onInvoice={id=>{setReviewInvoice(id);setView("invoices");}} writable={canWrite} demo={demoMode} revision={revision} />}
            {view === "invoices" && (
              <InvoiceCenter key={revision} initialDocument={reviewInvoice} clearInitial={()=>setReviewInvoice(null)}
                user={user}
                demoMode={demoMode}
                onToast={setToast}
              />
            )}
            {view === "movements" && <MovementHistory key={`${search}-${revision}`} demo={demoMode} search={search} />}
            {view === "access" && <AccessView user={user} />}
          </>
        )}
      </main>
      <MobileDock view={view} onChange={setView} inventoryCount={data?.total} />
      {inspect && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-label="Ficha do lote">
        <h2>{inspect.description}</h2><p>Saldo · {formatPrimaryStockQuantity(inspect)}</p><p>Lote · {inspect.batch_number || "Não informado"}</p><p>Validade · {inspect.expires_on || "Não informada"}</p><p>Local · {inspect.location || "Não informado"}</p><p>Custo unitário · {inspect.unit_price>0 ? money.format(inspect.unit_price) : "Não informado"}</p><p>Preço de venda · {inspect.sale_unit_price>0 ? money.format(inspect.sale_unit_price) : "Não informado"}</p>
        <button autoFocus className="secondary-button" onClick={()=>setInspect(null)}>Fechar ficha</button></section></div>}
      {modal && canWrite && (
        <ItemModal
          mode={modal}
          item={selected}
          actorId={user.user_id}
          canChangeUnit={canWrite}
          demoMode={demoMode}
          onClose={() => { setModal(null); load(); }}
          onSaved={(message) => {
            setModal(null);
            setToast(message);
            load();
          }}
        />
      )}
      {invoiceItem && (
        <InvoiceModal
          item={invoiceItem}
          demoMode={demoMode}
          onClose={() => setInvoiceItem(null)}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <Check />
          {toast}
        </div>
      )}
    </div>
  );
}

function NavButton({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      className={active ? "nav-item active" : "nav-item"}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && <b>{count}</b>}
    </button>
  );
}

function MobileDock({
  view,
  onChange,
  inventoryCount,
}: {
  view: View;
  onChange: (view: View) => void;
  inventoryCount?: number;
}) {
  const items: {
    view: View;
    label: string;
    icon: React.ReactNode;
    primary?: boolean;
  }[] = [
    { view: "overview", label: "Início", icon: <LayoutDashboard /> },
    { view: "operations", label: "Operações", icon: <ClipboardList /> },
    { view: "invoices", label: "Notas", icon: <FileText /> },
    { view: "inventory", label: "Estoque", icon: <Boxes />, primary: true },
    { view: "movements", label: "Histórico", icon: <ClipboardList /> },
    { view: "access", label: "Acesso", icon: <ShieldCheck /> },
  ];
  return (
    <nav className="mobile-dock" aria-label="Navegação principal">
      {items.map((item) => (
        <button
          key={item.view}
          className={`${view === item.view ? "active" : ""}${item.primary ? " primary" : ""}`}
          aria-current={view === item.view ? "page" : undefined}
          aria-label={
            item.primary && inventoryCount !== undefined
              ? `Estoque, ${inventoryCount} registros`
              : item.label
          }
          onClick={() => onChange(item.view)}
        >
          <span>
            {item.icon}
            {item.primary && inventoryCount !== undefined && (
              <b>{inventoryCount}</b>
            )}
          </span>
          <small>{item.label}</small>
        </button>
      ))}
    </nav>
  );
}

type ListPage<T> = {items:T[];total:number};
function useListPage<T>(loadPage:(page:number)=>Promise<ListPage<T>>, page:number) {
  const [result,setResult]=useState<{loader:typeof loadPage;page:number;attempt:number;data?:ListPage<T>;error?:string}>();
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let current=true;
    loadPage(page).then(data=>{
      if(current)setResult({loader:loadPage,page,attempt,data});
    }).catch(e=>{
      if(current)setResult({loader:loadPage,page,attempt,error:e?.message || String(e)});
    });
    return ()=>{current=false;};
  },[loadPage,page,attempt]);
  const visible=result?.loader===loadPage && result.page===page && result.attempt===attempt ? result : undefined;
  return {data:visible?.data,error:visible?.error,retry:()=>setAttempt(n=>n+1)};
}

function ListPager({page,size,total,onPage,label}:{page:number;size:number;total:number;onPage:(n:number)=>void;label:string}){
  return <nav className="pagination" aria-label={label}><span>{total ? (page-1)*size+1 : 0}–{Math.min(page*size,total)} de {total}</span><div>
    <button disabled={page<=1} onClick={()=>onPage(page-1)}>Anterior</button>
    <button disabled={page*size>=total} onClick={()=>onPage(page+1)}>Próxima</button>
  </div></nav>;
}

function MovementHistory({search,demo}:{search:string;demo:boolean}){
  const [page,setPage]=useState(1);
  const cutoff=useRef<string|null>(null);
  const size=80;
  const fetchPage=useCallback(async(n:number)=>{
    if(demo){
      const all=getDemoMovements(search);
      return {items:all.slice((n-1)*size,n*size),total:all.length};
    }
    const {data,error}=await supabase!.rpc("agrolico_inventory_movements_page_v1",{p_search:search,p_page:n,p_limit:size,p_as_of:cutoff.current});
    if(error)throw error;
    cutoff.current=data.as_of;
    return data as ListPage<Movement>;
  },[search,demo]);
  const result=useListPage(fetchPage,page);
  if(result.error)return <p role="alert">{result.error} <button onClick={result.retry}>Tentar novamente</button></p>;
  if(!result.data)return <p>Carregando movimentações…</p>;
  return <><ListPager page={page} size={size} total={result.data.total} onPage={setPage} label="Páginas do histórico"/>
    <MovementTable movements={result.data.items}/></>;
}

function AlertQueue({demo,onNavigate,onEdit}:{demo:boolean;onNavigate:(view:View)=>void;onEdit:(item:StockItem)=>void}){
  const [page,setPage]=useState(1);
  const size=5;
  const fetchPage=useCallback(async(n:number)=>{
    if(demo)return getDemoDashboard("","attention",n,size,"status","asc");
    const {data,error}=await supabase!.rpc("agrolico_inventory_dashboard_v2",{p_search:"",p_status:"attention",p_page:n,p_page_size:size,p_sort_by:"status",p_sort_direction:"asc"});
    if(error)throw error;
    return data as DashboardData;
  },[demo]);
  const {data,error,retry}=useListPage(fetchPage,page);
  return <article className="panel alerts-panel">
    <header><div><p className="eyebrow">Fila de atenção</p><h2>O que pede ação</h2>
      <button className="secondary-button" onClick={()=>onNavigate("operations")}>Abrir pendências</button></div>
      {data && <span className="count-badge">{data.total}</span>}</header>
    {error ? <p role="alert">{error} <button onClick={retry}>Tentar novamente</button></p> : !data ? <p>Carregando alertas…</p> : <>
      <div className="alert-list">{data.items.map(item=><button key={item.stock_item_id} onClick={()=>onEdit(item)}>
        <AlertTriangle/><div><strong>{item.description}</strong><span>{flagLabels(item).join(" · ")}</span></div><ChevronRight/>
      </button>)}</div>
      {!data.total && <EmptyState icon={<Check/>} label="Nenhum lote em atenção."/>}
      {data.total>size && <ListPager page={page} size={size} total={data.total} onPage={setPage} label="Páginas dos alertas"/>}
    </>}
  </article>;
}

function flagLabels(item:StockItem){
  return (item.flags ?? []).map(f=>f==="conversion_pending" ? "Conteúdo da embalagem pendente" : statusLabels[f]);
}
function chartBalance(item:StockItem){
  if(item.quantity_liters!=null)return {value:item.quantity_liters,unit:"L"};
  if(item.quantity_kg!=null)return {value:item.quantity_kg,unit:"KG"};
  return {value:item.quantity,unit:item.unit.trim().toUpperCase()};
}

function Overview({
  demo,
  data,
  movements,
  onNavigate,
  onEdit,
}: {
  demo: boolean;
  data: DashboardData;
  movements: Movement[];
  onNavigate: (view: View) => void;
  onEdit: (item: StockItem) => void;
}) {
  const groups=new Map<string,{item:StockItem;value:number}[]>();
  for(const item of data.items.slice(0,7)){
    const {unit,value}=chartBalance(item);
    const rows=groups.get(unit) ?? [];
    rows.push({item,value});
    groups.set(unit,rows);
  }
  return (
    <div className="view-stack">
      <section className="metric-grid">
        <Metric
          label="Custo em estoque"
          value={money.format(data.summary.inventory_value)}
          detail={data.summary.unpriced_count ? `Valor parcial · ${data.summary.unpriced_count} lotes com preço pendente` : `${data.summary.lot_count} lotes ativos`}
          icon={<CircleDollarSign />}
          tone="dark"
        />
        <Metric
          label="Valor de venda"
          value={money.format(data.summary.sale_inventory_value)}
          detail={`${data.summary.unpriced_count ? "Valores parciais · " : ""}Margem potencial ${money.format(data.summary.sale_inventory_value - data.summary.inventory_value)}`}
          icon={<ArrowUpRight />}
        />
        <Metric
          label="Produtos ativos"
          value={String(data.summary.sku_count)}
          detail="descrições + unidades"
          icon={<Boxes />}
        />
        <Metric
          label="Atenção agora"
          value={String(data.summary.attention_count ?? 0)}
          detail={`${data.summary.low_count} com estoque baixo · ${data.summary.out_count} sem saldo · ${data.summary.conversion_pending_count ?? 0} com conversão pendente`}
          icon={<AlertTriangle />}
          tone="warning"
        />
        <Metric
          label="Próximos do vencimento"
          value={String(data.summary.expiring_count)}
          detail={`${data.summary.expired_count} já vencidos`}
          icon={<CalendarClock />}
          tone="danger"
        />
      </section>
      <section className="overview-grid">
        <article className="panel stock-map">
          <header>
            <div>
              <p className="eyebrow">Distribuição atual</p>
              <h2>Saldo por lote</h2>
            </div>
            <button
              className="text-button"
              onClick={() => onNavigate("inventory")}
            >
              Ver estoque <ArrowRight />
            </button>
          </header>
          <div className="bar-list">
            {Array.from(groups,([unit,rows])=>{
              const maximum=Math.max(0,...rows.map(r=>r.value));
              return <section key={unit} aria-label={`Saldos em ${unit}`}><h3>Saldos em {unit}</h3>
                {rows.map(({item,value})=><button key={item.stock_item_id} className="bar-row" onClick={()=>onEdit(item)}>
                  <span className="bar-label"><b>{item.description}</b><small>{[item.batch_number && `Lote ${item.batch_number}`,formatPackageDetail(item)].filter(Boolean).join(" · ") || item.source_label}</small></span>
                  <span className="bar-track"><i style={{width:`${maximum ? value/maximum*100 : 0}%`}}/></span>
                  <strong>{number.format(value)} {unit}</strong>
                </button>)}</section>;
            })}
          </div>
          {!data.items.length && (
            <EmptyState label="Nenhum item encontrado com os filtros atuais." />
          )}
        </article>
        <AlertQueue demo={demo} onEdit={onEdit} onNavigate={onNavigate}/>
      </section>
      <section className="panel recent-panel">
        <header>
          <div>
            <p className="eyebrow">Rastreabilidade</p>
            <h2>Movimentações recentes</h2>
          </div>
          <button
            className="text-button"
            onClick={() => onNavigate("movements")}
          >
            Ver histórico <ArrowRight />
          </button>
        </header>
        <MovementRows movements={movements.slice(0, 5)} />
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
  icon,
  tone = "",
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ReactNode;
  tone?: string;
}) {
  return (
    <article className={`metric ${tone}`}>
      <span className="metric-icon">{icon}</span>
      <p>{label}</p>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function InventoryTable({
  data,
  page,
  onPage,
  canWrite,
  onEdit,
  onAdjust,
  onInvoices,
  onArchive,
  onExport,
  exporting,
  sortBy,
  sortDirection,
  onSort,
}: {
  data: DashboardData;
  page: number;
  onPage: (page: number) => void;
  canWrite: boolean;
  onEdit: (item: StockItem) => void;
  onAdjust: (item: StockItem) => void;
  onInvoices: (item: StockItem) => void;
  onArchive: (item: StockItem) => void;
  onExport: (format: "xlsx" | "pdf") => void;
  exporting: "xlsx" | "pdf" | null;
  sortBy: InventorySortKey;
  sortDirection: "asc" | "desc";
  onSort: (key: InventorySortKey) => void;
}) {
  return (
    <section className="panel table-panel inventory-table-panel">
      <header>
        <div>
          <p className="eyebrow">{data.total} registros</p>
          <h2>Itens e lotes</h2>
        </div>
        <div className="inventory-header-tools">
          <div className="inventory-sort-mobile">
            <select value={sortBy} onChange={(event) => onSort(event.target.value as InventorySortKey)} aria-label="Ordenar estoque por">
              <option value="description">Produto</option>
              <option value="quantity">Saldo</option>
              <option value="expires_on">Validade</option>
              <option value="unit_price">Custo unitário</option>
              <option value="sale_unit_price">Preço de venda</option>
              <option value="sale_line_total">Valor de venda</option>
              <option value="created_at">Data de registro</option>
              <option value="invoice">Nota fiscal</option>
              <option value="status">Status</option>
            </select>
            <button type="button" onClick={() => onSort(sortBy)} aria-label={`Ordenação ${sortDirection === "asc" ? "crescente" : "decrescente"}`}>
              {sortDirection === "asc" ? <ChevronUp /> : <ChevronDown />}
            </button>
          </div>
          <div className="legend">
            <span>
              <i className="dot danger" />
              Vencido
            </span>
            <span>
              <i className="dot warning" />
              Atenção
            </span>
            <span>
              <i className="dot ok" />
              Em dia
            </span>
          </div>
          <ExportMenu onExport={onExport} exporting={exporting} />
        </div>
      </header>
      <div className="table-scroll">
        <table className="inventory-table">
          <thead>
            <tr>
              <SortableHeader label="Produto" sortKey="description" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Saldo" sortKey="quantity" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Validade" sortKey="expires_on" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Custo unit." sortKey="unit_price" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Preço de venda" sortKey="sale_unit_price" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Valor de venda" sortKey="sale_line_total" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Data de registro" sortKey="created_at" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Nota fiscal" sortKey="invoice" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <SortableHeader label="Status" sortKey="status" activeKey={sortBy} direction={sortDirection} onSort={onSort} />
              <th>
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.stock_item_id}>
                <td data-label="Produto">
                  <button className="product-cell" onClick={() => onEdit(item)}>
                    <b>{item.description}</b>
                    <span>
                      {item.batch_number
                        ? `Lote ${item.batch_number}`
                        : "Sem lote"}
                      {item.location ? ` · ${item.location}` : ""}
                    </span>
                  </button>
                </td>
                <td data-label="Saldo" className="quantity-cell">
                  <strong>{formatPrimaryStockQuantity(item)}</strong>
                  {isVolumePackageStock(item) && (
                    <small className="package-detail">{formatPackageDetail(item)}</small>
                  )}
                  {item.conversion_pending && (
                    <small className="conversion-pending">Conteúdo por embalagem pendente</small>
                  )}
                  <small>Mín. {number.format(item.minimum_quantity)}</small>
                </td>
                <td data-label="Validade">
                  {item.expires_on ? (
                    date.format(new Date(`${item.expires_on}T12:00:00`))
                  ) : (
                    <span className="muted">Não informada</span>
                  )}
                </td>
                <td data-label="Custo unit.">
                  {item.unit_price > 0 ? money.format(item.unit_price) : canWrite ? <button className="document-link" onClick={() => onEdit(item)}>Informar custo</button> : "Não informado"}
                </td>
                <td data-label="Preço de venda">
                  <strong>{item.sale_unit_price > 0 ? money.format(item.sale_unit_price) : "Não informado"}</strong>
                </td>
                <td data-label="Valor de venda">
                  <strong>{item.sale_unit_price > 0 ? money.format(item.sale_line_total) : "A calcular"}</strong>
                </td>
                <td data-label="Data de registro">
                  <span className="registration-date">{dateTime.format(new Date(item.created_at))}</span>
                </td>
                <td data-label="Nota fiscal">
                  {item.invoice_number && <small>NF {item.invoice_number}</small>}
                  <button
                    className="document-link"
                    onClick={() => onInvoices(item)}
                  >
                    <FileText />
                    {item.source_type === "NF" ? "Baixar nota" : "Baixar comprovante"}
                  </button>
                </td>
                <td data-label="Status">
                  <StatusBadge status={item.status} />
                  {item.flags?.includes("low") && item.status!=="low" && <StatusBadge status="low"/>}
                </td>
                <td data-label="Ações">
                  <div className="row-actions">
                    {canWrite && (
                      <>
                        <button
                          title="Movimentar saldo"
                          onClick={() => onAdjust(item)}
                        >
                          <SlidersHorizontal />
                        </button>
                        <button
                          title="Editar item"
                          onClick={() => onEdit(item)}
                        >
                          <Edit3 />
                        </button>
                        <button
                          title="Arquivar item"
                          disabled={
                            item.quantity !== 0 || item.status === "archived"
                          }
                          onClick={() => onArchive(item)}
                        >
                          <Archive />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.items.length && (
        <EmptyState label="Nenhum item corresponde à busca ou ao filtro." />
      )}
      {data.page_count > 1 && (
        <footer className="pagination">
          <span>
            Página {page} de {data.page_count}
          </span>
          <div>
            <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
              <ChevronLeft />
              Anterior
            </button>
            <button
              disabled={page >= data.page_count}
              onClick={() => onPage(page + 1)}
            >
              Próxima
              <ChevronRight />
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}

function SortableHeader({
  label,
  sortKey,
  activeKey,
  direction,
  onSort,
}: {
  label: string;
  sortKey: InventorySortKey;
  activeKey: InventorySortKey;
  direction: "asc" | "desc";
  onSort: (key: InventorySortKey) => void;
}) {
  const active = sortKey === activeKey;
  return (
    <th aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}>
      <button className={`sort-header ${active ? "active" : ""}`} type="button" onClick={() => onSort(sortKey)}>
        <span>{label}</span>
        {active ? (direction === "asc" ? <ChevronUp /> : <ChevronDown />) : <ArrowUpDown />}
      </button>
    </th>
  );
}

function ExportMenu({
  onExport,
  exporting,
}: {
  onExport: (format: "xlsx" | "pdf") => void;
  exporting: "xlsx" | "pdf" | null;
}) {
  const [open, setOpen] = useState(false);
  const choose = (format: "xlsx" | "pdf") => {
    setOpen(false);
    onExport(format);
  };
  return (
    <div className="export-menu">
      <button
        className="export-trigger"
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={Boolean(exporting)}
        onClick={() => setOpen((value) => !value)}
      >
        {exporting ? <LoaderCircle className="spin" /> : <Download />}
        <span>
          {exporting ? `Gerando ${exporting.toUpperCase()}` : "Exportar"}
        </span>
        <ChevronDown />
      </button>
      {open && (
        <div className="export-options" role="menu">
          <button role="menuitem" onClick={() => choose("xlsx")}>
            <FileSpreadsheet />
            <span>
              <strong>Planilha Excel</strong>
              <small>Custo do estoque em .xlsx</small>
            </span>
          </button>
          <button role="menuitem" onClick={() => choose("pdf")}>
            <FileText />
            <span>
              <strong>Relatório PDF</strong>
              <small>Relatório de custo para impressão</small>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function MovementTable({ movements }: { movements: Movement[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section className="panel table-panel movement-audit">
      <header>
        <div>
          <p className="eyebrow">Histórico unificado</p>
          <h2>Entradas, saídas e ajustes</h2>
        </div>
        <span className="audit-note">
          <ShieldCheck />
          Autoria e saldos rastreados
        </span>
      </header>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Movimento</th>
              <th>Produto / lote</th>
              <th>Variação</th>
              <th>Saldo</th>
              <th>Responsável</th>
              <th>Origem</th>
              <th>
                <span className="sr-only">Detalhes</span>
              </th>
            </tr>
          </thead>
          {movements.map((m) => {
            const key = `${m.source}-${m.id}`;
            const isExpanded = expanded === key;
            return (
              <tbody
                key={key}
                className={
                  isExpanded ? "movement-group expanded" : "movement-group"
                }
              >
                <tr
                  className="movement-summary-row"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => setExpanded(isExpanded ? null : key)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setExpanded(isExpanded ? null : key);
                    }
                  }}
                >
                  <td className="movement-mobile-cell" colSpan={8}>
                    <MovementType type={m.movement_type} />
                    <span className="movement-mobile-main">
                      <strong>{m.description}</strong>
                      <small>
                        {dateTime.format(new Date(m.occurred_at))}
                        {m.batch_number ? ` · Lote ${m.batch_number}` : ""}
                      </small>
                    </span>
                    <b
                      className={
                        m.quantity_delta >= 0 ? "positive" : "negative"
                      }
                    >
                      {m.quantity_delta >= 0 ? "+" : ""}
                      {number.format(m.quantity_delta)} {m.unit}
                    </b>
                    <ChevronDown className="movement-mobile-chevron" />
                  </td>
                  <td data-label="Data">
                    <time>{dateTime.format(new Date(m.occurred_at))}</time>
                  </td>
                  <td data-label="Movimento">
                    <MovementType type={m.movement_type} />
                  </td>
                  <td data-label="Produto / lote">
                    <span className="movement-product">
                      <strong>{m.description}</strong>
                      <small>
                        {m.batch_number
                          ? `Lote ${m.batch_number}`
                          : "Sem lote informado"}
                      </small>
                    </span>
                  </td>
                  <td
                    data-label="Variação"
                    className={m.quantity_delta >= 0 ? "positive" : "negative"}
                  >
                    {m.quantity_delta >= 0 ? "+" : ""}
                    {number.format(m.quantity_delta)} {m.unit}
                  </td>
                  <td data-label="Saldo">{movementBalance(m)}</td>
                  <td data-label="Responsável">
                    <span className="movement-actor">
                      <strong>{m.actor || "Sistema"}</strong>
                      <small>
                        {m.actor_role
                          ? roleLabel(m.actor_role)
                          : m.channel === "whatsapp"
                            ? "Via WhatsApp"
                            : "Automação"}
                      </small>
                    </span>
                  </td>
                  <td data-label="Origem">
                    <span className="movement-source">
                      <strong>{m.reference || m.source}</strong>
                      <small>{m.source}</small>
                    </span>
                  </td>
                  <td data-label="Detalhes">
                    <button
                      className="movement-detail-toggle"
                      aria-expanded={isExpanded}
                      aria-label={`${isExpanded ? "Ocultar" : "Ver"} detalhes de ${m.description}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setExpanded(isExpanded ? null : key);
                      }}
                    >
                      <ChevronDown />
                    </button>
                  </td>
                </tr>
                {isExpanded && (
                  <tr className="movement-detail-row">
                    <td colSpan={8}>
                      <MovementTrace movement={m} />
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>
      </div>
      {!movements.length && (
        <EmptyState label="Nenhuma movimentação encontrada." />
      )}
    </section>
  );
}

function MovementRows({
  movements,
  asTable = false,
}: {
  movements: Movement[];
  asTable?: boolean;
}) {
  if (asTable)
    return (
      <>
        {movements.map((m) => (
          <tr key={`${m.source}-${m.id}`}>
            <td>{dateTime.format(new Date(m.occurred_at))}</td>
            <td>
              <MovementType type={m.movement_type} />
            </td>
            <td>
              <strong>{m.description}</strong>
            </td>
            <td className={m.quantity_delta >= 0 ? "positive" : "negative"}>
              {m.quantity_delta >= 0 ? "+" : ""}
              {number.format(m.quantity_delta)} {m.unit}
            </td>
            <td>{m.actor || "Sistema"}</td>
            <td>{m.reason || m.source}</td>
          </tr>
        ))}
      </>
    );
  return (
    <div className="movement-list">
      {movements.map((m) => (
        <div className="movement-row" key={`${m.source}-${m.id}`}>
          <MovementType type={m.movement_type} iconOnly />
          <div>
            <strong>{m.description}</strong>
            <span>{m.reason || m.source}</span>
          </div>
          <b className={m.quantity_delta >= 0 ? "positive" : "negative"}>
            {m.quantity_delta >= 0 ? "+" : ""}
            {number.format(m.quantity_delta)} {m.unit}
          </b>
          <time>{dateTime.format(new Date(m.occurred_at))}</time>
        </div>
      ))}
    </div>
  );
}

function MovementTrace({ movement: m }: { movement: Movement }) {
  return (
    <div className="movement-trace">
      <div className="trace-card">
        <span>Responsável</span>
        <strong>{m.actor || "Sistema"}</strong>
        <small>
          {[m.actor_email, m.actor_role ? roleLabel(m.actor_role) : null]
            .filter(Boolean)
            .join(" · ") ||
            (m.channel === "whatsapp"
              ? "Operação recebida pelo WhatsApp"
              : "Operação automática")}
        </small>
      </div>
      <div className="trace-card">
        <span>Saldo rastreado</span>
        <strong>{movementBalance(m)}</strong>
        <small>
          Variação de {m.quantity_delta >= 0 ? "+" : ""}
          {number.format(m.quantity_delta)} {m.unit}
        </small>
      </div>
      <div className="trace-card">
        <span>Cadastro do item</span>
        <strong>
          {m.source_type === "NF"
            ? "Originado por nota fiscal"
            : m.source_type === "AVULSO"
              ? "Cadastro avulso"
              : m.source}
        </strong>
        <small>
          {m.item_created_at
            ? `Registrado em ${dateTime.format(new Date(m.item_created_at))}`
            : "Data original não disponível"}
        </small>
      </div>
      <div className="trace-card">
        <span>Lote e validade</span>
        <strong>{m.batch_number || "Sem lote"}</strong>
        <small>
          {m.expires_on
            ? `Validade ${date.format(new Date(`${m.expires_on}T12:00:00`))}`
            : "Validade não informada"}
        </small>
      </div>
      <div className="trace-card">
        <span>Valor e localização</span>
        <strong>
          {m.unit_price != null
            ? money.format(m.unit_price) + " / " + m.unit
            : "Preço não informado"}
        </strong>
        <small>{m.location || "Localização não informada"}</small>
      </div>
      <div className="trace-card trace-wide">
        <span>Motivo e campos afetados</span>
        <strong>{m.reason || "Sem motivo adicional"}</strong>
        <div className="trace-chips">
          {(m.changed_fields?.length
            ? m.changed_fields
            : [movementLabel(m.movement_type)]
          ).map((field) => (
            <i key={field}>{field}</i>
          ))}
        </div>
      </div>
      <div className="trace-card trace-id">
        <span>Referência de auditoria</span>
        <code>{m.id}</code>
        <small>
          {m.channel === "whatsapp"
            ? "Canal WhatsApp · identificadores pessoais protegidos"
            : "Canal painel web"}
        </small>
      </div>
    </div>
  );
}

function movementBalance(movement: Movement) {
  if (movement.quantity_before == null || movement.quantity_after == null)
    return "—";
  return `${number.format(movement.quantity_before)} → ${number.format(movement.quantity_after)} ${movement.unit}`;
}

function MovementType({
  type,
  iconOnly = false,
}: {
  type: string;
  iconOnly?: boolean;
}) {
  const incoming = ["entrada", "create", "restore"].includes(
    type.toLowerCase(),
  );
  const icon = incoming ? (
    <ArrowDownLeft />
  ) : type === "edit" ? (
    <Edit3 />
  ) : (
    <ArrowUpRight />
  );
  return (
    <span className={`movement-type ${incoming ? "in" : "out"}`}>
      {icon}
      {!iconOnly && movementLabel(type)}
    </span>
  );
}

function AccessView({ user }: { user: AppUser }) {
  return (
    <div className="access-grid">
      <section className="panel access-hero">
        <ShieldCheck />
        <p className="eyebrow">SESSÃO AUTENTICADA</p>
        <h2>{user.display_name}</h2>
        <p>{user.email}</p>
        <span className="role-chip">{roleLabel(user.role)}</span>
      </section>
      <section className="panel permissions">
        <p className="eyebrow">Permissões da função</p>
        <h2>O que este acesso permite</h2>
        <ul>
          {permissionList(user.role).map((text) => (
            <li key={text}>
              <Check />
              {text}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel security-copy">
        <Settings />
        <h2>Segurança por padrão</h2>
        <p>
          O navegador não acessa as tabelas diretamente. Cada operação passa por
          uma função protegida no Supabase, valida sua função e grava autoria,
          horário e valores anteriores e posteriores.
        </p>
      </section>
    </div>
  );
}

function ItemModal({
  mode,
  item,
  actorId,
  canChangeUnit,
  demoMode,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit" | "adjust";
  item: StockItem | null;
  actorId: string;
  canChangeUnit: boolean;
  demoMode: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [originalForm] = useState<ItemForm>(() =>
    item
      ? {
          stock_item_id: item.stock_item_id,
          description: item.description,
          quantity: mode === "adjust" ? "" : String(item.quantity),
          unit: item.unit,
          batch_number: item.batch_number ?? "",
          expires_on: item.expires_on ?? "",
          unit_price: item.unit_price > 0 ? String(item.unit_price) : "",
          sale_unit_price: item.sale_unit_price > 0 ? String(item.sale_unit_price) : "",
          minimum_quantity: String(item.minimum_quantity),
          location: item.location ?? "",
          notes: item.notes ?? "",
          reason: "",
        }
      : emptyForm,
  );
  const [form, setForm] = useState(originalForm);
  const [direction, setDirection] = useState<Direction>("in");
  const [changingUnit, setChangingUnit] = useState(false);
  const [quantityUnit, setQuantityUnit] = useState(item?.unit ?? "");
  const [invoiceFiles, setInvoiceFiles] = useState<File[]>([]);
  const hasUnsavedEdits = invoiceFiles.length > 0 ||
    (Object.keys(originalForm) as (keyof ItemForm)[]).some(key => form[key] !== originalForm[key]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [needsFreshLot, setNeedsFreshLot] = useState(false);
  const [operation, setOperation] = useState<InventoryOperation | null>(null);
  const [ready, setReady] = useState(demoMode);
  const submitting = useRef(false);
  const scope = JSON.stringify([actorId, mode, item?.stock_item_id ?? "new"]);
  const pendingAdjustment = operation?.payload.action === "adjust" ? operation.payload : null;
  const pack = pendingAdjustment
    ? (pendingAdjustment.expected_measure_unit
      ? {size:Number(pendingAdjustment.expected_package_size), unit:String(pendingAdjustment.expected_measure_unit)}
      : null)
    : adjustmentPackage(item);
  const stockUnit = String(operation?.payload.expected_stock_unit ?? item?.unit ?? "");
  const factor = pack && quantityUnit === pack.unit ? pack.size : 1;
  const originalBalance = Number(operation?.payload.expected_quantity ?? item?.quantity ?? 0);
  const preview = adjustmentPreview(originalBalance, form.quantity, factor, direction);
  const locked = saving || !ready || needsFreshLot || Boolean(operation);
  function restore(previous: InventoryOperation) {
    setOperation(previous);
    setForm(previous.form);
    setInvoiceFiles(previous.attachments.map(a => a.file));
    if (previous.payload.direction) setDirection(previous.payload.direction as Direction);
    if (previous.payload.quantity_unit) setQuantityUnit(String(previous.payload.quantity_unit));
  }
  useEffect(() => {
    if (demoMode) return;
    let current = true;
    pendingOperation(scope).then(previous => {
      if (!current) return;
      if (previous) restore(previous);
      setReady(true);
    }).catch(() => {
      if (current) setError("O navegador não conseguiu abrir a operação pendente. Reabra o painel para tentar novamente.");
    });
    return () => { current = false; };
  }, [scope, demoMode]);
  const update = (key: keyof ItemForm, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const updateCost = (value: string) =>
    setForm((prev) => {
      const followsSuggestion =
        !prev.sale_unit_price ||
        Math.abs(
          Number(prev.sale_unit_price) - Number(prev.unit_price || 0) * 1.6,
        ) < 0.000001;
      return {
        ...prev,
        unit_price: value,
        sale_unit_price: followsSuggestion
          ? String(Number((Number(value || 0) * 1.6).toFixed(6)))
          : prev.sale_unit_price,
      };
    });
  function selectInvoices(files: FileList | null) {
    const selected = Array.from(files ?? []);
    const allowed = [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ];
    const invalid = selected.find(
      (file) => !allowed.includes(file.type) || !file.size || file.size > 10 * 1024 * 1024 || file.name.length > 240,
    );
    if (invalid) {
      setInvoiceFiles([]);
      setError(
        `Confira o arquivo ${invalid.name}. Aceitamos PDF, JPG, PNG ou WebP, com conteúdo, até 10 MB e nome de até 240 caracteres.`,
      );
      return;
    }
    if (selected.length > 5) {
      setInvoiceFiles([]);
      setError("Envie no máximo 5 arquivos por item.");
      return;
    }
    setError("");
    setInvoiceFiles(selected);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || !ready || needsFreshLot || (mode === "adjust" && !operation && (!preview || preview.error))) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    const proposed =
      mode === "adjust"
        ? {
            action: "adjust",
            stock_item_id: item!.stock_item_id,
            direction,
            quantity: Number(form.quantity),
            quantity_unit: quantityUnit,
            expected_quantity: originalBalance,
            expected_package_size: pack?.size ?? 1,
            expected_measure_unit: pack?.unit ?? null,
            expected_stock_unit: stockUnit,
            reason: form.reason,
          }
        : {
            action: mode,
            stock_item_id: item?.stock_item_id,
            description: form.description,
            quantity: Number(form.quantity || 0),
            unit: form.unit,
            batch_number: form.batch_number || null,
            expires_on: form.expires_on || null,
            unit_price: Number(form.unit_price || 0),
            sale_unit_price: Number(
              form.sale_unit_price ||
                (Number(form.unit_price || 0) * 1.6).toFixed(6),
            ),
            minimum_quantity: Number(form.minimum_quantity || 0),
            location: form.location || null,
            notes: form.notes || null,
            reason: form.reason || null,
          };
    async function save() {
      const existing = demoMode ? operation : await pendingOperation(scope);
      if (existing && existing.id !== operation?.id) {
        restore(existing);
        return;
      }
      if (operation && !existing) {
        onSaved("A operação já foi concluída.");
        return;
      }
      const id = existing?.id ?? crypto.randomUUID();
      const work: InventoryOperation = existing ?? {
        scope, id, form, payload: {...proposed, operation_id:id}, stockItemId:null,
        attachments:invoiceFiles.map(file => ({id:crypto.randomUUID(),file,uploaded:false,attached:false})),
      };
      async function retain(first = false) {
        if (!demoMode) await retainOperation(work, first);
        setOperation({...work});
      }
      if (!existing) await retain(true);
      if (!work.stockItemId) {
        const result = demoMode
          ? {data:mutateDemo(mode === "adjust" ? {...work.payload,quantity:preview!.amount} : work.payload), error:null, status:200}
          : await supabase!.rpc("agrolico_inventory_mutate_v2", {p:work.payload});
        if (result.error || !result.data?.success) {
          // A structured rejection from PostgREST or the RPC rules out a commit.
          // Timeouts, gateway failures and a malformed response keep the same ID.
          const stale = result.error?.code === "40001";
          const rejected = ["40001","22023","42501"].includes(result.error?.code ?? "") ||
            result.data?.success === false || (result.status >= 400 && result.status < 500 &&
            result.status !== 408 && result.status !== 429 && Boolean(result.error?.code));
          if (rejected) {
            if (!demoMode) await releaseOperation(scope);
            setOperation(null);
            if (stale) setNeedsFreshLot(true);
          }
          throw new Error(result.error?.message || result.data?.message || "O banco não confirmou a operação. Tente novamente.");
        }
        work.stockItemId = result.data.stock_item_id || item?.stock_item_id;
        if (!work.stockItemId) throw new Error("O banco não retornou o identificador do item. Retome a operação.");
        await retain();
      }
      for (const attachment of work.attachments) {
        if (attachment.attached) continue;
        if (demoMode) attachDemoDocuments(work.stockItemId, [attachment.file]);
        else await uploadInventoryDocument(actorId, work.stockItemId, attachment, retain);
        attachment.attached = true;
        await retain();
      }
      if (!demoMode) await releaseOperation(scope);
      onSaved(
        mode === "create"
          ? `Item adicionado${invoiceFiles.length ? " com a nota fiscal" : ""}.`
          : mode === "edit"
            ? `Dados do item atualizados${invoiceFiles.length ? " e nota anexada" : ""}.`
            : "Saldo movimentado com sucesso.",
      );
    }
    try {
      if (!demoMode && navigator.locks) {
        await navigator.locks.request("agrolico-inventory:" + scope, {ifAvailable:true}, async lock => {
          if (!lock) throw new Error("Esta operação está sendo salva em outra aba.");
          await save();
        });
      } else await save();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível concluir a operação. Tente novamente.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  async function finishWithoutPendingFiles() {
    if (submitting.current || !operation?.stockItemId) return;
    submitting.current = true;
    setSaving(true);
    try {
      async function finish() {
        if (!demoMode && (await pendingOperation(scope))?.id === operation?.id) await releaseOperation(scope);
        onSaved("Cadastro salvo. O envio dos anexos pendentes foi encerrado.");
      }
      if (!demoMode && navigator.locks) {
        await navigator.locks.request("agrolico-inventory:" + scope, {ifAvailable:true}, async lock => {
          if (!lock) throw new Error("Aguarde o envio em andamento na outra aba.");
          await finish();
        });
      } else await finish();
    } catch {
      setError("Não foi possível encerrar o envio dos anexos. Tente novamente.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  if (changingUnit && item) {
    return <UnitChangeDialog item={item} actor={actorId} demo={demoMode}
      close={() => setChangingUnit(false)} done={onSaved}/>;
  }
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => !saving && e.target === e.currentTarget && onClose()}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <header>
          <div>
            <p className="eyebrow">
              {mode === "create"
                ? "Novo registro"
                : mode === "edit"
                  ? "Cadastro completo"
                  : "Entrada ou saída"}
            </p>
            <h2 id="modal-title">
              {mode === "create"
                ? "Adicionar item"
                : mode === "edit"
                  ? "Detalhes do item"
                  : item?.description}
            </h2>
          </div>
          <button aria-label="Fechar" disabled={saving} onClick={onClose}>
            <X />
          </button>
        </header>
        <form onSubmit={submit}>
          <fieldset className="inventory-mutation-fields" disabled={locked}>
          {mode === "adjust" ? (
            <>
              <div className="segmented">
                <button
                  type="button"
                  className={direction === "in" ? "active" : ""}
                  onClick={() => setDirection("in")}
                >
                  <Plus />
                  Entrada
                </button>
                <button
                  type="button"
                  className={direction === "out" ? "active" : ""}
                  onClick={() => setDirection("out")}
                >
                  <Minus />
                  Saída
                </button>
                <button
                  type="button"
                  className={direction === "set" ? "active" : ""}
                  onClick={() => setDirection("set")}
                >
                  <SlidersHorizontal />
                  Definir saldo
                </button>
              </div>
              <div className="current-balance">
                {pendingAdjustment ? "Saldo considerado na prévia" : "Saldo atual"}{" "}
                <strong>
                  {pendingAdjustment
                    ? `${number.format(originalBalance)} ${stockUnit}${pack ? ` · ${number.format(originalBalance * pack.size)} ${pack.unit}` : ""}`
                    : item ? formatStockBalance(item) : "0"}
                </strong>
              </div>
              {pack && (
                <label>Unidade da movimentação
                  <select value={quantityUnit} onChange={e => setQuantityUnit(e.target.value)}>
                    <option value={stockUnit}>{stockUnit} · embalagem</option>
                    <option value={pack.unit}>{pack.unit === "L" ? "L · litros" : "KG · quilogramas"}</option>
                  </select>
                </label>
              )}
              <label>
                Quantidade ({quantityUnit})
                <input
                  required
                  min="0"
                  step="0.0001"
                  type="number"
                  value={form.quantity}
                  onChange={(e) => update("quantity", e.target.value)}
                />
              </label>
              {preview && item && (
                <div className={preview.error ? "form-error" : "adjustment-preview"} aria-live="polite">
                  {preview.error || <>
                    {pack && <span>Equivalência de {number.format(preview.amount)} {stockUnit} em {number.format(preview.amount * pack.size)} {pack.unit}</span>}
                    <strong>Saldo após movimentar: {number.format(preview.result)} {stockUnit}{pack && ` · ${number.format(preview.result * pack.size)} ${pack.unit}`}</strong>
                  </>}
                </div>
              )}
              <label>
                Motivo da movimentação
                <textarea
                  required
                  value={form.reason}
                  onChange={(e) => update("reason", e.target.value)}
                  placeholder="Ex.: contagem física, perda, recebimento..."
                />
              </label>
            </>
          ) : (
            <div className="form-grid">
              <label className="span-2">
                Descrição do produto
                <input
                  required
                  value={form.description}
                  onChange={(e) => update("description", e.target.value)}
                />
              </label>
              {mode === "create" && (
                <label>
                  Quantidade inicial
                  <input
                    required
                    min="0"
                    step="0.0001"
                    type="number"
                    value={form.quantity}
                    onChange={(e) => update("quantity", e.target.value)}
                  />
                </label>
              )}
              <label>
                Unidade
                <input
                  required
                  value={form.unit}
                  readOnly={mode === "edit"}
                  onChange={(e) => update("unit", e.target.value.toUpperCase())}
                  placeholder="UN, KG, L..."
                />
              </label>
              {mode === "edit" && canChangeUnit && <div>
                <button type="button" className="secondary-button" disabled={hasUnsavedEdits}
                  aria-describedby={hasUnsavedEdits ? "unit-unsaved-edits" : undefined}
                  onClick={() => setChangingUnit(true)}>Alterar unidade do lote</button>
                {hasUnsavedEdits && <p id="unit-unsaved-edits" role="status">
                  Para alterar a unidade, salve a edição e os anexos ou clique em Cancelar para descartá-los. Depois, reabra o item.
                </p>}
              </div>}
              <label>
                Lote
                <input
                  value={form.batch_number}
                  onChange={(e) => update("batch_number", e.target.value)}
                />
              </label>
              <label>
                Validade
                <input
                  type="date"
                  value={form.expires_on}
                  onChange={(e) => update("expires_on", e.target.value)}
                />
              </label>
              <label>
                Custo unitário
                <input
                  required
                  min="0"
                  step="0.000001"
                  type="number"
                  value={form.unit_price}
                  onChange={(e) => updateCost(e.target.value)}
                />
              </label>
              <label>
                Preço de venda
                <input
                  required
                  min="0"
                  step="0.000001"
                  type="number"
                  value={form.sale_unit_price}
                  onChange={(e) => update("sale_unit_price", e.target.value)}
                />
                <small>Sugerido: 60% acima do custo; pode ser editado.</small>
              </label>
              <label>
                Estoque mínimo
                <input
                  required
                  min="0"
                  step="0.0001"
                  type="number"
                  value={form.minimum_quantity}
                  onChange={(e) => update("minimum_quantity", e.target.value)}
                />
              </label>
              <label className="span-2">
                Localização
                <input
                  value={form.location}
                  onChange={(e) => update("location", e.target.value)}
                  placeholder="Ex.: Galpão A · Prateleira 3"
                />
              </label>
              <label className="span-2">
                Observações
                <textarea
                  value={form.notes}
                  onChange={(e) => update("notes", e.target.value)}
                />
              </label>
              <label className="span-2 upload-field">
                <span>
                  Nota fiscal do item <small>opcional</small>
                </span>
                <span className="upload-drop">
                  <UploadCloud />
                  <strong>
                    {invoiceFiles.length
                      ? `${invoiceFiles.length} arquivo(s) selecionado(s)`
                      : "Clique para selecionar a nota"}
                  </strong>
                  <small>PDF, JPG, PNG ou WebP · até 10 MB por arquivo</small>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(e) => selectInvoices(e.target.files)}
                  />
                </span>
                {invoiceFiles.length > 0 && (
                  <span className="selected-files">
                    {invoiceFiles.map((file, index) => (
                      <span key={operation?.attachments[index]?.id ?? `${index}-${file.name}`}>
                        <Paperclip />
                        {file.name}
                        <b>{operation?.attachments[index]?.attached ? "Anexado" : formatBytes(file.size)}</b>
                      </span>
                    ))}
                  </span>
                )}
              </label>
              {mode === "edit" && (
                <label className="span-2">
                  Motivo da edição
                  <textarea
                    required
                    value={form.reason}
                    onChange={(e) => update("reason", e.target.value)}
                    placeholder="Explique o que está sendo corrigido"
                  />
                </label>
              )}
            </div>
          )}
          </fieldset>
          {operation && !saving && (
            <p role="status">{operation.stockItemId
              ? "Item salvo. Retome o envio das notas fiscais pendentes."
              : "Aguardando confirmação. Retome a mesma operação para consultar o resultado."}</p>
          )}
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle />
              {error}
            </div>
          )}
          <footer>
            <button
              type="button"
              className="secondary-button"
              onClick={onClose}
              disabled={saving}
            >
              {operation ? "Voltar ao estoque" : "Cancelar"}
            </button>
            {operation?.stockItemId && operation.attachments.some(a => !a.attached) && (
              <button type="button" className="secondary-button" disabled={saving} onClick={finishWithoutPendingFiles}>
                Concluir sem os anexos pendentes
              </button>
            )}
            {needsFreshLot ? <button type="button" className="primary-button" onClick={onClose}>Atualizar saldo</button>
            : <button className="primary-button" disabled={saving || !ready || (!operation && mode === "adjust" && Boolean(preview?.error))}>
              {saving && <LoaderCircle className="spin" />}
              {operation?.stockItemId ? "Retomar envio" : operation ? "Retomar operação" : "Salvar alteração"}
            </button>}
          </footer>
        </form>
      </section>
    </div>
  );
}

async function uploadInventoryDocument(
  actorId: string,
  stockItemId: string,
  attachment: InventoryOperation["attachments"][number],
  retain: () => Promise<void>,
) {
    const file = attachment.file;
    const safeName = file.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .slice(-120);
    const objectPath = `${actorId}/${stockItemId}/${attachment.id}-${safeName}`;
    if (!attachment.uploaded) {
      const { error } = await supabase!.storage.from("agrolico-inventory-documents")
        .upload(objectPath, file, { contentType: file.type, upsert: false });
      // Only this frozen file and its persisted UUID can generate this path.
      // A duplicate response can follow a completed upload whose reply was lost.
      if (error && !("statusCode" in error && String(error.statusCode) === "409") &&
          !/^(the resource already exists|duplicate)$/i.test(error.message)) throw new Error(error.message);
      attachment.uploaded = true;
      await retain();
    }
    const { data, error: attachError } = await supabase!.rpc(
      "agrolico_inventory_attach_document_v1",
      {
        p: {
          stock_item_id: stockItemId,
          storage_bucket: "agrolico-inventory-documents",
          storage_object_path: objectPath,
          file_name: file.name,
          mime_type: file.type,
          size_bytes: file.size,
        },
      },
    );
    if (attachError || !data?.success) throw new Error(attachError?.message || "O vínculo da nota fiscal está pendente.");
}

function InvoiceModal({
  item,
  demoMode,
  onClose,
}: {
  item: StockItem;
  demoMode: boolean;
  onClose: () => void;
}) {
  const [documents, setDocuments] = useState<InventoryDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading,setDownloading] = useState(false);
  const [downloadStatus,setDownloadStatus] = useState("");
  const [preview, setPreview] = useState<InventoryDocument | null>(null);
  useEffect(() => {
    let active = true;
    async function loadDocuments() {
      if (demoMode) {
        if (active) {
          setDocuments(getDemoDocuments(item.stock_item_id));
          setLoading(false);
        }
        return;
      }
      const { data, error: rpcError } = await supabase!.rpc(
        "agrolico_inventory_documents_v1",
        { p_stock_item_id: item.stock_item_id },
      );
      if (!active) return;
      if (rpcError) setError(rpcError.message);
      else {
        const files = (data ?? []) as InventoryDocument[];
        setDocuments(files);
        if (files.length === 1) await saveDocument(files[0]);
      }
      setLoading(false);
    }
    void loadDocuments().catch(() => { if(active){setError("Não foi possível consultar os arquivos.");setLoading(false);} });
    return () => {
      active = false;
    };
  }, [demoMode, item.stock_item_id]);

  async function openDocument(document: InventoryDocument) {
    if (demoMode) {
      setPreview(document);
      return;
    }
    await saveDocument(document);
  }

  async function saveDocument(file: InventoryDocument) {
    setDownloading(true);
    setError("");
    try {
      await downloadDocument(file);
      setDownloadStatus("Download iniciado.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao baixar o arquivo.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        className="modal invoice-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="invoice-title"
      >
        <header>
          <div>
            <p className="eyebrow">Documentos do estoque</p>
            <h2 id="invoice-title">{item.source_type === "NF" ? "Arquivos da nota" : "Comprovante de origem"}</h2>
            <p className="modal-subtitle">{item.description}</p>
          </div>
          <button aria-label="Fechar" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="invoice-content">
          {downloadStatus && <p role="status">{downloadStatus}</p>}
          {error && <p role="alert">{error}</p>}
          {loading ? (
            <div className="invoice-loading">
              <LoaderCircle className="spin" />
              Buscando documentos...
            </div>
          ) : error && !documents.length ? null : documents.length === 0 ? (
            <EmptyState
              icon={<FileText />}
              label="Nenhuma nota fiscal vinculada a este item."
            />
          ) : (
            <div className="invoice-list">
              {documents.map((document) => (
                <article
                  className="invoice-row"
                  key={`${document.bucket}-${document.id}`}
                >
                  <span className="invoice-icon">
                    {document.mime_type?.startsWith("image/") ? (
                      <FileImage />
                    ) : (
                      <FileText />
                    )}
                  </span>
                  <div>
                    <strong>{document.file_name}</strong>
                    <span>
                      {document.source === "nota_fiscal"
                        ? "Nota recebida pelo AgroLico"
                        : "Anexo enviado pelo painel"}{" "}
                      ·{" "}
                      {document.size_bytes
                        ? formatBytes(document.size_bytes)
                        : "tamanho não informado"}
                    </span>
                    <small>
                      Vinculada em{" "}
                      {dateTime.format(new Date(document.created_at))}
                    </small>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={downloading} onClick={() => openDocument(document)}
                  >
                    <Download />
                    {downloading ? "Baixando…" : "Baixar arquivo"}
                  </button>
                </article>
              ))}
            </div>
          )}
          {preview && (
            <div className="demo-invoice">
              <span className="demo-watermark">DEMONSTRAÇÃO</span>
              <div className="demo-invoice-head">
                <img src="/logoagrolico.jpg" alt="" />
                <div>
                  <small>Documento fiscal de exemplo</small>
                  <strong>{preview.file_name}</strong>
                </div>
              </div>
              <div className="demo-invoice-data">
                <span>
                  Produto<strong>{item.description}</strong>
                </span>
                <span>
                  Quantidade
                  <strong>
                    {formatStockBalance(item)}
                  </strong>
                </span>
                <span>
                  Valor do estoque
                  <strong>{money.format(item.line_total)}</strong>
                </span>
              </div>
              <p>
                Esta visualização existe apenas no modo demonstração. No painel
                autenticado, o documento original é aberto por um link privado
                temporário.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function StatusBadge({ status }: { status: StockStatus }) {
  return (
    <span className={`status status-${status}`}>
      <i />
      {statusLabels[status]}
    </span>
  );
}
function EmptyState({
  label,
  icon,
}: {
  label: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ?? <Eye />}
      <span>{label}</span>
    </div>
  );
}
function ContentSkeleton() {
  return (
    <div className="skeleton-grid">
      <i />
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}
function roleLabel(role: string) {
  return role === "manager"
    ? "Gestor"
    : role === "operator"
      ? "Operador"
      : "Visualizador";
}
function movementLabel(type: string) {
  const labels: Record<string, string> = {
    create: "Cadastro",
    entrada: "Entrada",
    in: "Entrada",
    out: "Saída",
    edit: "Edição",
    archive: "Arquivamento",
    restore: "Restauração",
    set: "Ajuste de saldo",
    venda: "Venda",
    perda: "Perda",
    devolucao: "Devolução",
    correcao: "Correção",
    ajuste_manual: "Ajuste manual",
  };
  return labels[type.toLowerCase()] ?? type;
}
function isVolumePackageStock(item: StockItem) {
  const count = item.package_count ?? item.gallon_count;
  const size = item.package_volume_liters ?? item.gallon_volume_liters ?? item.package_mass_kg;
  const canonicalQuantity = item.quantity_liters ?? item.quantity_kg;
  return (
    ["GL", "BD", "UN"].includes(String(item.package_unit ?? item.unit).trim().toUpperCase()) &&
    count != null &&
    size != null &&
    canonicalQuantity != null
  );
}

function formatPrimaryStockQuantity(item: StockItem) {
  if (isVolumePackageStock(item) && item.quantity_liters != null) return `${number.format(item.quantity_liters)} L`;
  if (isVolumePackageStock(item) && item.quantity_kg != null) return `${number.format(item.quantity_kg)} KG`;
  return `${number.format(item.quantity)} ${item.unit}`;
}

function formatPackageDetail(item: StockItem) {
  if (!isVolumePackageStock(item)) return "";
  const count = item.package_count ?? item.gallon_count!;
  const size = item.package_volume_liters ?? item.gallon_volume_liters ?? item.package_mass_kg!;
  const sizeUnit = item.package_mass_kg != null ? "KG" : "L";
  const packageUnit = String(item.package_unit ?? item.unit).trim().toUpperCase();
  const label = packageUnit === "BD"
    ? count === 1 ? "balde" : "baldes"
    : packageUnit === "GL"
      ? count === 1 ? "galão" : "galões"
      : count === 1 ? "unidade" : "unidades";
  return `${number.format(count)} ${label} de ${number.format(size)} ${sizeUnit}`;
}

function formatStockBalance(item: StockItem) {
  const primary = formatPrimaryStockQuantity(item);
  const packages = formatPackageDetail(item);
  return packages ? `${primary} · ${packages}` : primary;
}
function permissionList(role: string) {
  if (role === "manager")
    return [
      "Visualizar todo o estoque e histórico",
      "Cadastrar, editar e movimentar itens",
      "Arquivar itens sem saldo",
      "Gerenciar usuários diretamente no Supabase",
    ];
  if (role === "operator")
    return [
      "Visualizar todo o estoque e histórico",
      "Cadastrar, editar e movimentar itens",
      "Arquivar itens sem saldo",
    ];
  return ["Visualizar todo o estoque", "Consultar movimentações e alertas"];
}

export default App;
