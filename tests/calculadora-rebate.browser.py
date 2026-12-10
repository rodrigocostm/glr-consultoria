"""Chromium smoke test: CHROMIUM_BIN=<path> python tests/calculadora-rebate.browser.py."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parent.parent

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for width in (390,1440):
        page=b.new_page(viewport={'width':width,'height':900})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        def req(r):
            u=urlparse(r.request.url)
            if u.netloc!='glr.test':return r.abort()
            if u.path=='/calculadora.html':return r.fulfill(path=str(ROOT/'calculadora.html'),content_type='text/html; charset=utf-8')
            if u.path=='/js/calculadora-rebate.js':return r.fulfill(path=str(ROOT/u.path.lstrip('/')),content_type='application/javascript; charset=utf-8')
            return r.abort()
        page.route('**/*',req)
        page.goto('https://glr.test/calculadora.html')
        for k,v in {'valor':'120','custos':'2.5','imposto':'1','ads':'6','custofixo':'5','praticado':'199.9'}.items():
            page.locator('#f-'+k).fill(v)
        expect(page.locator('#r-lucro-unidade')).to_contain_text('5,43')
        sel=page.get_by_label('Unidade do rebate')
        expect(sel).to_have_value('reais')
        page.get_by_label('Rebate (R$) — opcional').fill('3')
        expect(page.locator('#r-lucro-unidade')).to_contain_text('8,43')
        sel.select_option('percentual')
        campo=page.get_by_label('Rebate (%) — opcional')
        campo.fill('5')
        expect(page.locator('#r-lucro-unidade')).to_contain_text('15,42')
        expect(page.locator('#r-extrato')).to_contain_text('5% sobre o preço de venda')
        expect(page.locator('#r-preco')).to_contain_text('180,38')
        expect(page.locator('#r-preco-minimo')).to_contain_text('180,38')
        page.locator('#f-margem').fill('10')
        expect(page.locator('#r-preco')).to_contain_text('215,22')
        expect(page.locator('#r-preco-minimo')).to_contain_text('180,38')
        campo.fill('30')
        expect(page.locator('#r-extrato')).to_contain_text('limitado ao valor da comissão')
        expect(page.locator('#r-lucro-unidade')).to_contain_text('33,41')
        campo.fill('101')
        expect(page.locator('#resultado-vazio')).to_contain_text('entre 0% e 100%')
        expect(page.locator('#resultado')).not_to_be_visible()
        sel.select_option('reais')
        expect(page.get_by_label('Rebate (R$) — opcional')).to_have_value('3')
        expect(page.locator('#r-lucro-unidade')).to_contain_text('8,43')
        assert sel.bounding_box()['x']+sel.bounding_box()['width'] <= width
        assert not errors,errors
        page.close()
        print(f'{width}px: R$, %, teto de comissão, lucro, preço mínimo e sugerido OK.')
    b.close()
