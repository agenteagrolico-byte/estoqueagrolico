"""Run against a local Vite server. Every Supabase request is intercepted."""
import base64
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.getenv("TEST_APP_URL", "http://127.0.0.1:4187")
assert urlparse(base).hostname in ("localhost", "127.0.0.1")
env = (Path(__file__).resolve().parents[1] / ".env.local").read_text()
project = urlparse(re.search(r"^VITE_SUPABASE_URL=(.*)$", env, re.M)[1].strip().strip('"')).hostname.split(".")[0]
expiry = int(time.time()) + 3600
user = {"id":"10000000-0000-4000-8000-000000000001","email":"test@example.test","aud":"authenticated"}
def encode(obj):
    return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")
token = encode({"alg":"HS256","typ":"JWT"})+"."+encode({"sub":user["id"],"exp":expiry,"iat":expiry-3600,"role":"authenticated"})+".dGVzdA"
session = {"access_token":token,"refresh_token":"local-test","user":user,"token_type":"bearer","expires_at":expiry,"expires_in":3600}
lot = {"id":"fixture","name":"Roundup Original","description":"Roundup","qty":7,"unit":"UN","liters":140,"kg":None,"volume":20,"mass":None,"packaged":True,"nf":"12.543","original":"ROUNDUP GL","presentation":"Galão"}
size_lots = [{**lot,"id":"pack-"+u,"name":"Teste embalagem "+u,"unit":u,"source_type":"AVULSO" if u=="UN" else "NF","nf":None if u=="UN" else "12.543","volume":None,"liters":None,
              "issuer":"fixture-issuer","code":"fixture-code",
              "package_measure_units":(["L","KG"] if u=="UN" else ["L"])} for u in ("BD","GL","UN")]
size_lots.append({**size_lots[-1],"id":"converted-pack","package_measure_units":[]})
line = {"row":1,"name":"Roundup","recipe":"1260","pending":{"name":"Roundup","quantity":2,"unit":"L","reason":"Vínculo pendente"},"lots":[]}
book = {"id":"book","photo":"teste.png","request":"req","editable":True,"operation":"Aplicação teste","status":"blocked","lines":[line],"blockers":[]}

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    for width, role in [(1280,"manager"),(390,"viewer")]:
        blank = {"row":2,"name":None,"posted":None,"pending":None}
        book["lines"] = [line,blank]
        page = browser.new_page(viewport={"width":width,"height":850},service_workers="block")
        page.set_default_timeout(8000)
        errors, writes = [], []
        requests = []
        history = []
        page.on("pageerror", lambda e:errors.append(str(e)))
        page.add_init_script(f"sessionStorage.setItem('sb-{project}-auth-token',{json.dumps(json.dumps(session))});")
        attachment = {"id":"doc","bucket":"agrolico-nfs","object_path":"nf.pdf","file_name":"NF-12543.pdf","mime_type":"application/pdf","source":"nota_fiscal","created_at":"2026-12-01T10:00:00Z"}
        files = [attachment]
        stock = {"stock_item_id":"fixture","description":"Produto teste","quantity":2,"unit":"L","status":"ok","source_type":"NF","minimum_quantity":0,"created_at":"2026-12-01T10:00:00Z","unit_price":0,"sale_unit_price":0}
        def serve(route):
            url = urlparse(route.request.url)
            if url.hostname in ("127.0.0.1","localhost"):
                return route.continue_()
            rpc = url.path.split("/")[-1]
            requests.append(rpc)
            assert rpc!="agrolico_ops_snapshot_v1"
            header={k:book[k] for k in ("id","request","status","editable","operation")}
            result = {"agrolico_inventory_me_v1":dict(user,role=role,display_name="Operador",active=True),"agrolico_ops_queue_v1":{"lots":size_lots,"books":[header],"pre_entry":[dict(id="pre-entry",number="999",blockers=["Conferir a unidade"])]},"agrolico_inventory_movements_v1":[]}.get(rpc)
            if rpc == "agrolico_ops_line_choices_v1":
                result=[dict(lot,same_product=True,recipe_match=True)]
            if rpc=="agrolico_ops_equivalent_lots_v1":
                result=[size_lots[-1]]
            if rpc=="agrolico_ops_book_page_v1":
                payload=route.request.post_data_json
                matches=not payload["p_search"] or payload["p_search"].casefold() in book["operation"].casefold()
                rows=[dict(header,photo=book["photo"])] + [dict(header,id="extra-"+str(n),operation="Caderno "+str(n),photo="") for n in range(2,10)]
                if payload["p_search"]:
                    rows=[rows[0]] if matches else []
                offset=(payload["p_page"]-1)*payload["p_size"]
                result=dict(books=rows[offset:offset+payload["p_size"]],total=len(rows))
            if rpc=="agrolico_ops_book_detail_v1":
                result=dict(decisions=book.get("decisions",[]),followup=None) if route.request.post_data_json["p_history"] else book
            if rpc == "agrolico_ops_pending_work_v1":
                opened="2026-10-29T12:00:00Z"
                result=[
                    dict(subject="invite",id="expired",label="12.543",state="expired",opened=opened,updated=opened,expires="2026-11-26T12:00:00Z",contact="Leandro",reason="O código venceu.",history=[]),
                    dict(subject="book",id="req",label="Aplicação teste",state="blocked",opened=opened,updated=opened,expires=None,contact="Remetente do caderno",reason="Quantidade pendente.",history=history),
                ]
            if rpc == "agrolico_ops_record_pending_review_v1":
                p=route.request.post_data_json["p"]
                assert role=="manager" and p["subject_id"]=="req" and p["decision"]=="waiting" and p["operation_id"]
                history.append(dict(at="2026-12-11T12:00:00Z",actor="Operador",decision="waiting",owner=p["owner"],note=p["note"]))
                result={"message":"Acompanhamento registrado."}
            if url.path.endswith("/agrolico-cadernos/teste.png"):
                return route.fulfill(content_type="image/png",body=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXu8AAAAASUVORK5CYII="))
            if "/storage/v1/object/" in url.path:
                return route.fulfill(content_type="application/pdf",body=b"%PDF-1.4 fixture")
            if rpc=="agrolico_inventory_dashboard_v2":
                result={"summary":{"lot_count":1,"unpriced_count":1,"sku_count":1,"inventory_value":0,"sale_inventory_value":0,"expiring_count":0,"expired_count":0,"low_count":0,"out_count":0},"items":[stock],"total":1,"page":1,"page_count":1}
            if rpc=="agrolico_inventory_documents_v1":
                result=files
            if rpc == "agrolico_panel_ignore_notebook_line_v1":
                assert route.request.post_data_json == {"p_request":"req","p_row":2,"p_reason":"Linha em branco"}
                blank["ignored"] = True
                book["decisions"]=[dict(row="2",kind="ignore_line",reason="Linha em branco",actor="Operador de teste",at="2026-12-11T12:00:00Z")]
                result = {"ignored":True}
            if rpc == "agrolico_ops_resolve_v1":
                pack = route.request.post_data_json["p"]
                if pack["kind"]=="standalone_size":
                    assert role=="manager" and pack["stock_id"]=="pack-UN" and pack["unit"]=="KG" and pack["size"]=="2.5"
                    return route.fulfill(json={"message":"Correção de conteúdo registrada."})
                writes.append(route.request.post_data_json["p"])
                if len(writes) == 1:
                    result = {"line_status":"pending","message":"Saldo insuficiente no lote escolhido.","lines":{}}
                else:
                    result = {"line_status":"posted","message":"Correção registrada","lines":{"1":{"movement_id":"movement"}}}
                    book["lines"] = [{**line,"posted":{**line["pending"],"movement_id":"movement"},"pending":None},blank]
            route.fulfill(json=result if result is not None else {}, status=200 if result is not None else 404)
        page.route("**/*",serve)
        page.goto(base)
        page.get_by_role("button",name="Operações",exact=True).click()
        expect(page.get_by_text("Convite expirado",exact=True)).to_be_visible()
        expect(page.get_by_text("Responsável pela confirmação · Leandro",exact=True)).to_be_visible()
        if role=="manager":
            page.get_by_role("button",name="Registrar acompanhamento").click()
            review=page.get_by_role("dialog",name="Acompanhamento da pendência")
            review.get_by_label("Pessoa responsável").fill("Responsável de teste")
            review.get_by_label("Informação recebida").fill("Conferir a aplicação com o responsável.")
            review.get_by_role("button",name="Salvar acompanhamento").click()
            expect(page.get_by_text("Responsável pelo acompanhamento · Responsável de teste",exact=True)).to_be_visible()
        else:
            expect(page.get_by_role("button",name="Registrar acompanhamento")).to_have_count(0)
        page.get_by_text("Notas pendentes antes da entrada (1)").click()
        expect(page.get_by_role("button",name="Abrir nota na Central Fiscal")).to_be_visible()
        assert "agrolico_ops_book_detail_v1" not in requests and "agrolico_ops_book_page_v1" not in requests
        page.get_by_role("button",name="Conferir linhas e foto").click()
        expect(page.get_by_text("Vínculo pendente")).to_be_visible()
        photo = page.get_by_role("img",name="Foto original de Aplicação teste")
        expect(photo).to_be_visible()
        assert photo.evaluate("img => img.complete && img.naturalWidth > 0")
        if role=="manager":
            blank_row = page.locator(".ops-row").filter(has_text="Produto a identificar")
            page.get_by_text("Informar conteúdo das embalagens (3)",exact=True).click()
            for native in ("BD","GL","UN"):
                row=page.locator(".ops-row").filter(has_text="Teste embalagem "+native)
                row.get_by_role("button",name="Informar conteúdo").click()
                form=page.get_by_role("dialog")
                units=form.get_by_role("combobox")
                expect(units.locator("option")).to_have_text(["L","KG"] if native=="UN" else ["L"])
                expect(form.get_by_text("Aplicar também a lotes equivalentes")).to_have_count(0)
                if native=="UN":
                    units.select_option("KG")
                    form.get_by_label("Conteúdo por embalagem").fill("2.5")
                    form.get_by_label("Evidência da correção").fill("Conteúdo do saco confirmado na nota.")
                    form.get_by_text("Aplicar correção",exact=True).click()
                else: form.get_by_role("button",name="Cancelar").click()
                expect(form).to_have_count(0)
            blank_row.get_by_role("button",name="Excluir linha").click()
            page.get_by_role("button",name="Cancelar").click()
            blank_row.get_by_role("button",name="Excluir linha").click()
            page.get_by_label("Motivo da exclusão").select_option("Linha em branco")
            page.get_by_role("button",name="Confirmar exclusão").click()
            expect(blank_row).to_have_count(0)
            page.get_by_text("Escolher lote de origem",exact=True).click()
            page.get_by_label("Lote de origem").select_option("fixture")
            page.get_by_label("Evidência da correção").fill("NF 12.543")
            page.get_by_text("Aplicar correção",exact=True).click()
            dialog = page.get_by_role("dialog")
            expect(dialog.get_by_role("alert")).to_have_text("Saldo insuficiente no lote escolhido.")
            expect(dialog.get_by_label("Lote de origem")).to_have_value("fixture")
            dialog.get_by_label("Corrigir quantidade").fill("1")
            dialog.get_by_text("Aplicar correção",exact=True).click()
            expect(dialog).to_have_count(0)
            expect(page.get_by_text("Escolher lote de origem",exact=True)).to_have_count(0)
            expect(page.get_by_role("status").filter(has_text="Correção registrada")).to_be_visible()
            assert writes[0]["row"]==1 and writes[0]["stock_id"]=="fixture"
        else:
            expect(page.get_by_role("button",name="Excluir linha")).to_have_count(0)
            expect(page.get_by_text("Escolher lote de origem",exact=True)).to_have_count(0)
        nav = page.get_by_role("navigation",name="Operações do estoque")
        expect(nav.get_by_role("button")).to_have_count(2)
        start=len(requests)
        nav.get_by_role("button",name="Cadernos").click()
        history_button=page.get_by_text("Histórico de decisões",exact=True).first
        expect(history_button).to_be_visible()
        assert "agrolico_ops_book_detail_v1" not in requests[start:] and "agrolico_ops_queue_v1" not in requests[start:]
        history_button.click()
        expect(page.get_by_text("Linha em branco",exact=True)).to_be_visible()
        expect(page.get_by_text("Operador de teste ·",exact=False)).to_be_visible()
        expect(photo).to_be_visible()
        expect(page.get_by_role("button",name="Escolher lote de origem")).to_have_count(0)
        expect(page.get_by_role("button",name="Excluir linha")).to_have_count(0)
        expect(page.get_by_text("Receituário 1260")).to_have_count(0)
        pages=page.get_by_role("navigation",name="Páginas dos cadernos")
        pages.get_by_role("button",name="Próxima").click()
        expect(page.get_by_text("Caderno 9",exact=True)).to_be_visible()
        expect(page.get_by_text("Caderno 2",exact=True)).to_have_count(0)
        page.get_by_label("Pesquisar cadernos").fill("inexistente")
        expect(page.get_by_text("Nenhum caderno encontrado.")).to_be_visible()
        page.get_by_role("button",name=re.compile(r"^Estoque(?:$|[, 0-9])")).first.click()
        expect(page.get_by_text("A calcular",exact=True)).to_be_visible()
        if role=="viewer":
            page.get_by_role("button",name=re.compile("Produto teste")).first.click()
            detail=page.get_by_role("dialog",name="Ficha do lote")
            expect(detail.get_by_text("Produto teste")).to_be_visible()
            expect(detail.locator("input, select, textarea")).to_have_count(0)
            expect(detail.get_by_role("button",name="Salvar")).to_have_count(0)
            detail.get_by_role("button",name="Fechar ficha").click()
        with page.expect_download() as downloaded:
            page.get_by_role("button", name="Baixar nota").click()
        assert downloaded.value.suggested_filename=="NF-12543.pdf"
        assert downloaded.value.path().read_bytes()==b"%PDF-1.4 fixture"
        expect(page.get_by_role("dialog")).to_be_visible()
        page.get_by_role("button",name="Fechar",exact=True).click()
        files.append({**attachment,"id":"doc2","file_name":"pagina-2.pdf"})
        page.get_by_role("button",name="Baixar nota").click()
        expect(page.get_by_role("button",name="Baixar arquivo")).to_have_count(2)
        with page.expect_download() as second:
            page.get_by_role("button",name="Baixar arquivo").nth(1).click()
        assert second.value.suggested_filename=="pagina-2.pdf"
        page.get_by_role("button",name="Fechar",exact=True).click()
        expect(page.get_by_text("Itens e lotes",exact=True)).to_be_visible()
        assert len(page.context.pages)==1
        assert not errors,errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width,page.evaluate("Array.from(document.querySelectorAll('*')).filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,14).map(e=>[e.tagName,e.className,e.clientWidth])"))
        page.get_by_role("button",name="Operações",exact=True).click()
        page.get_by_text("Notas pendentes antes da entrada (1)").click()
        with page.expect_request(lambda req: req.url.endswith("/rpc/agrolico_inventory_invoice_detail_v1")) as opened:
            page.get_by_role("button",name="Abrir nota na Central Fiscal").click()
        assert "pre-entry" in opened.value.post_data_json.values()
        page.close()
    browser.close()
print("OK: pendências, fotos originais, galeria, downloads e permissões em desktop e celular")
