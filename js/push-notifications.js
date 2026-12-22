// ============================================================
// GLR Consultoria — Notificações Push de Vendas
// ============================================================

const PushNotif = {
  VAPID_PUBLIC_KEY: '',
  _usuario: '',
  _versao: 0,
  _cacheSessao: 'glr-push-session-v1',
  _chaveSessao: '/__glr_push_session',

  async _vincular(usuario) {
    if (!window.caches) return;
    const c = await window.caches.open(this._cacheSessao);
    if (usuario) {
      if (this._usuario !== usuario || localStorage.getItem('glr_push_dono') !== usuario) return;
      await c.put(this._chaveSessao, new Response(usuario));
    } else {
      await c.delete(this._chaveSessao);
    }
  },

  async sincronizarSessao(usuario) {
    usuario = String(usuario || '');
    if (!this.suportado()) return;
    if (this._usuario !== usuario) this._versao++;
    this._usuario = usuario;
    const dono = localStorage.getItem('glr_push_dono');
    if (!usuario || dono !== usuario) {
      await this._limparDispositivo();
      return;
    }
    await this._vincular(usuario);
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) void reg.update?.().catch(() => {});
  },

  // Retira primeiro a autorização local de exibir push. O cancelamento no
  // servidor é complementar e nunca decide se o navegador pode exibir algo.
  async _limparDispositivo() {
    localStorage.removeItem('glr_push_dono');
    localStorage.setItem('glr_push_ativo', '0');
    await this._vincular('').catch(() => {});
    const reg = await navigator.serviceWorker?.getRegistration()?.catch(() => null);
    if (!reg) return null;
    void reg.update?.().catch(() => {});
    const [sub] = await Promise.all([
      reg.pushManager.getSubscription().catch(() => null),
      reg.getNotifications?.().then(lista => lista.forEach(n => n.close())).catch(() => {}),
    ]);
    if (sub) await sub.unsubscribe().catch(() => {});
    return sub?.endpoint || null;
  },

  suportado() {
    return ('Notification' in window) && ('serviceWorker' in navigator) && ('PushManager' in window);
  },

  ativo() {
    return this.suportado() && Notification.permission === 'granted' && !!this._usuario && localStorage.getItem('glr_push_dono') === this._usuario;
  },

  _urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
  },

  async _sessao() {
    const { data } = await _sb.auth.getSession();
    if (!data?.session?.access_token) throw new Error('Entre novamente na sua conta para ativar notificações.');
    return data.session;
  },
  async _headers(sessao) {
    const s = sessao || await this._sessao();
    return {'Content-Type':'application/json',Authorization:'Bearer '+s.access_token};
  },
  async ativar() {
    if (!this.suportado()) {
      GLR.avisar('Seu navegador não suporta notificações push. Tente pelo Chrome ou Safari (iOS 16.4+, precisa "Adicionar à Tela de Início" antes de ativar).', 'info');
      return false;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      GLR.avisar('Permissão de notificação negada. Ative manualmente nas configurações do navegador se mudar de ideia.', 'info');
      return false;
    }

    try {
      const sessao = await this._sessao();
      const usuario = String(sessao.user?.id || '');
      const versao = this._versao;
      if (!usuario || this._usuario !== usuario || !window.caches) throw new Error('Não foi possível vincular o dispositivo à conta atual.');
      const conferirSessao = async () => {
        const atual = await this._sessao();
        if (versao !== this._versao || this._usuario !== usuario || atual.user?.id !== usuario) throw new Error('A conta mudou durante a ativação.');
      };
      const headers = await this._headers(sessao);
      const cfgResponse=await fetch('/api/push-subscribe',{headers});
      const cfg=await cfgResponse.json();
      if (cfg.pausado) throw new Error('Notificações push pausadas temporariamente.');
      if(!cfgResponse.ok || !cfg.pronto) throw new Error(cfg.error || 'Envio push ainda não configurado no servidor');
      this.VAPID_PUBLIC_KEY=cfg.publicKey;
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (sub) {
        const atual=sub.options?.applicationServerKey;
        const nova=this._urlBase64ToUint8Array(this.VAPID_PUBLIC_KEY);
        if(!atual || new Uint8Array(atual).some((v,i)=>v!==nova[i]) || atual.byteLength!==nova.length){await sub.unsubscribe();sub=null;}
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: this._urlBase64ToUint8Array(this.VAPID_PUBLIC_KEY),
        });
      }

      await conferirSessao();
      const r = await fetch('/api/push-subscribe', {
        method: 'POST',
        headers,
        body: JSON.stringify({...sub.toJSON(),vinculo:2}),
      });
      if (!r.ok) { const erro=await r.json().catch(()=>({})); throw new Error(erro.error || 'Falha ao registrar no servidor ('+r.status+')'); }

      await conferirSessao();
      localStorage.setItem('glr_push_dono', usuario);
      localStorage.setItem('glr_push_ativo', '1');
      await this._vincular(usuario);
      return true;
    } catch(e) {
      console.error('[Push] erro ao ativar:', e);
      GLR.avisar('Erro ao ativar notificações: ' + e.message, 'erro');
      return false;
    }
  },

  async desativar() {
    this._versao++;
    try {
      const endpoint = await this._limparDispositivo();
      if (endpoint) await fetch('/api/push-unsubscribe', {
        method: 'POST', headers: await this._headers(),
        body: JSON.stringify({ endpoint }), signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    } catch(e) { console.warn('[Push] erro ao desativar:', e); }
  },

  async _sub() { return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); },
  async _api(body) {
    const r=await fetch('/api/push-preferences',{method:'POST',headers:await this._headers(),body:JSON.stringify(body)});
    const d=await r.json();if(!r.ok)throw new Error(d.error || 'Falha ao salvar');return d;
  },
  async abrir() {
    let perfil;
    try{const r=await fetch('/api/push-subscribe',{headers:await this._headers()});perfil=await r.json();if(!r.ok)throw Error(perfil.error || 'Não foi possível verificar seu perfil');}catch(e){GLR.avisar(e.message, 'erro');return;}
    const portal=perfil.perfil==='portal';
    const opcoes=portal?[['vendas','Vendas novas'],['saldo','Saldo de Ads'],['metas','Metas'],['projecao','Queda de projeção'],['relatorio','Relatório da semana']]:[['vendometro','Resumo geral do Vendômetro · 9h, 13h, 18h e 22h'],['saldo','Saldo de Ads baixo ou zerado · identifica a conta'],['oscilacao','Oscilação de Ads · identifica a conta (50% e R$ 100)'],['resumo_diario','Resumo do dia anterior · 0h'],['gestores','Gestor bateu a meta diária'],['projecao','Cliente entrou com projeção em queda'],['curva_a','Produto curva A sem estoque'],['prejuizo','Produto vendido com prejuízo']];
    document.getElementById('glr-push-panel')?.remove();
    const d=document.createElement('dialog');d.id='glr-push-panel';
    d.style.cssText='width:min(480px,92vw);max-height:85vh;overflow:auto;padding:24px;border-radius:18px;border:1px solid var(--border);background:var(--bg-card,#fff);color:var(--text-primary,#111)';
    d.innerHTML=`<h2 style="margin-top:0">Notificações · ${portal?'Portal do cliente':'Consultoria GLR'}</h2><p>${portal?'Push de vendas, saldo de Ads, metas e projeção das contas autorizadas. Metas e projeção dependem das permissões do portal.':'Resultado geral da carteira no Vendômetro. Resumos gerais e exceções por cliente para Ads, queda de projeção e ruptura de curva A.'} Checagem a cada 5 minutos, conforme a atualização da base.</p>
    ${opcoes.map(([k,t])=>`<label style="display:block;margin:12px 0"><input type="checkbox" data-push="${k}" checked> ${t}</label>`).join('')}
    <label style="display:block;margin-top:16px">Contas <select id="push-contas" multiple size="5" style="display:block;width:100%;margin-top:8px"></select></label><small>Sem seleção = ${portal?'todas as suas contas autorizadas':'toda a carteira vinculada da consultoria'}. Toque nas contas para filtrar.</small>
    <label style="display:block;margin:16px 0"><input type="checkbox" data-push="silencio" checked> Horário de silêncio (Brasília)</label><label>Das <input id="push-inicio" type="number" min="0" max="23" value="23" style="width:60px"> às <input id="push-fim" type="number" min="0" max="23" value="7" style="width:60px"> horas</label>
    <p id="push-status" role="status">Carregando preferências…</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="push-save" class="btn btn-primary">Ativar e salvar</button>${portal?'':'<button id="push-test" class="btn btn-secondary">Enviar teste</button>'}<button id="push-off" class="btn btn-secondary">Desativar</button><button id="push-close" class="btn btn-secondary">Fechar</button></div>`;
    document.body.append(d);d.showModal();
    const status=d.querySelector('#push-status'),statusMsg=t=>status.textContent=t;
    d.querySelector('#push-close').onclick=()=>d.close();
    if (perfil.pausado) {
      statusMsg('Notificações push pausadas temporariamente. Os avisos continuam na central.');
      d.querySelector('#push-save').disabled = true;
      const teste=d.querySelector('#push-test');if(teste)teste.disabled = true;
      d.querySelector('#push-off').onclick = () => this.desativar();
      return;
    }
    let pronto=false;
    try {
      const contas=await MarketplaceAPI.listAccounts();const select=d.querySelector('#push-contas');
      const ids=new Set();for(const c of contas || []){const id=String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.param_to_use?.amazon_account_id || c.external_id);if(!id||ids.has(id)||(portal&&!(perfil.contasPermitidas||[]).map(String).includes(id)))continue;ids.add(id);const o=document.createElement('option');o.value=id;o.textContent=(c.nickname || c.shop_name || id)+' · '+(c.marketplace||'');select.append(o);}
      const sub=await this._sub();
      if(sub){const r=await fetch('/api/push-preferences?endpoint='+encodeURIComponent(sub.endpoint),{headers:await this._headers()});const data=await r.json();if(!r.ok && r.status!==404)throw Error(data.error || 'Falha ao carregar preferências');if(r.ok){const p=data.preferencias;for(const el of d.querySelectorAll('[data-push]'))el.checked=p[el.dataset.push]!==false;for(const o of select.options)o.selected=p.contas.includes(o.value);d.querySelector('#push-inicio').value=p.inicio;d.querySelector('#push-fim').value=p.fim;}}
      pronto=true;statusMsg(!this.ativo()?'Toque em Ativar e salvar para vincular este aparelho.':portal?'Os avisos do portal respeitam o horário de silêncio.':'Escolha os alertas e salve. O resumo de 0h e o teste ignoram o horário de silêncio. Os demais avisos respeitam o silêncio.');
    } catch(e){statusMsg('Não foi possível carregar as preferências. Feche e tente novamente.');}
    d.querySelector('#push-save').onclick=async()=>{
      if(!pronto)return;
      const p={contas:[...d.querySelector('#push-contas').selectedOptions].map(o=>o.value),inicio:+d.querySelector('#push-inicio').value,fim:+d.querySelector('#push-fim').value};for(const el of d.querySelectorAll('[data-push]'))p[el.dataset.push]=el.checked;
      if(!Number.isInteger(p.inicio)||p.inicio<0||p.inicio>23||!Number.isInteger(p.fim)||p.fim<0||p.fim>23){statusMsg('Informe horas de 0 a 23.');return;}
      try{if(!await this.ativar())return;const sub=await this._sub();await this._api({endpoint:sub.endpoint,preferencias:p});statusMsg('Notificações ativas e preferências salvas neste dispositivo.');if(typeof _atualizarIconePush==='function')_atualizarIconePush();}catch(e){statusMsg(e.message);}
    };
    if(!portal)d.querySelector('#push-test').onclick=async()=>{try{const sub=await this._sub();if(!sub || !this.ativo())throw Error('Ative e salve primeiro.');await this._api({endpoint:sub.endpoint,testar:true});statusMsg('Teste enviado. Confira a notificação no iPhone.');}catch(e){statusMsg(e.message);}};
    d.querySelector('#push-off').onclick=async()=>{await this.desativar();statusMsg('Notificações desativadas neste dispositivo.');if(typeof _atualizarIconePush==='function')_atualizarIconePush();};
  },
  async toggle() {
    if (this.ativo()) { await this.desativar(); return false; }
    return await this.ativar();
  },
};




