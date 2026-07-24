const TOKEN    = 'PON_AQUI_TU_TOKEN';
const SHEET_ID = 'PON_AQUI_EL_ID_DEL_SHEET';
const API      = 'https://api.telegram.org/bot' + TOKEN + '/';

const CATS = [['🍔','Comida'],['🚕','Transporte'],['🎉','Salida'],
              ['🏠','Servicios'],['💊','Salud'],['🛒','Otro']];

/* ── entrada ── */
function doPost(e) {
  const u = JSON.parse(e.postData.contents || '{}');

  // Actualización enviada por el dashboard de Finzen.
  if (u.action === 'updateDashboardBalance') {
    const chat = String(u.chat || (e.parameter && e.parameter.chat) || '');
    const amount = Number(u.balance);
    if (chat && Number.isFinite(amount)) {
      PropertiesService.getScriptProperties()
        .setProperty('dashboard_balance_' + chat, String(amount));
    }
    return json({ ok: true });
  }

  if (u.callback_query) return onCallback(u.callback_query);
  const m = u.message;
  if (m && m.text) handleText(m.chat.id, m.text.trim());
  return ok();
}

function handleText(chat, text) {
  if (text === '/start') {
    const url = ScriptApp.getService().getUrl() + '?chat=' + chat;
    reply(chat, '¡Listo! Toca una categoría y escribe el monto, o escribe "150 super".\n\n' +
                'Tu URL para conectar la app:\n' + url, mainKb());
    return;
  }
  if (text === '📊 Saldo'    || text === '/saldo')    { reply(chat, 'Saldo: ' + fmt(balance(chat)), mainKb()); return; }
  if (text === '📋 Pendiente'|| text === '/pendiente'){ reply(chat, pendingSummary(chat), mainKb()); return; }
  if (text === '💰 Ingreso') { setPending(chat, {mode:'income'}); reply(chat, '¿Cuánto ingresó?'); return; }

  // ¿es una categoría del teclado?
  const cat = CATS.find(c => text === c[0] + ' ' + c[1] || text === c[1]);
  if (cat) { setPending(chat, {category: cat[1]}); reply(chat, cat[1] + ' — ¿cuánto?'); return; }

  const p = parseAmt(text);
  if (!p) { reply(chat, 'Escribe un monto (ej. "150 super") o toca una categoría.', mainKb()); return; }

  if (p.rest) {                              // "150 super" → directo
    log(chat, p.income ? 'income' : 'expense', p.amount, p.rest);
    confirm(chat, p.income ? 'income' : 'expense', p.amount, p.rest);
    return;
  }
  const pend = getPending(chat);             // monto solo
  if (pend && pend.category) { log(chat,'expense',p.amount,pend.category); clearPending(chat); confirm(chat,'expense',p.amount,pend.category); return; }
  if (pend && pend.mode === 'income') { log(chat,'income',p.amount,'Ingreso'); clearPending(chat); confirm(chat,'income',p.amount,'Ingreso'); return; }
  setPending(chat, {amount: p.amount});      // pide categoría con botones
  reply(chat, '¿En qué gastaste ' + fmt(p.amount) + '?', null, catInline());
}

function onCallback(cb) {
  const chat = cb.message.chat.id;
  if (cb.data && cb.data.indexOf('cat:') === 0) {
    const cat = cb.data.slice(4);
    const pend = getPending(chat);
    if (pend && pend.amount) {
      log(chat, 'expense', pend.amount, cat); clearPending(chat);
      edit(chat, cb.message.message_id, (cat==='Pendiente'?'⏳':'🔴') + ' ' + fmt(pend.amount) + ' · ' + cat + '\nSaldo: ' + fmt(balance(chat)));
    }
  }
  answer(cb.id);
  return ok();
}

/* ── datos ── */
function sheet() { return SpreadsheetApp.openById(SHEET_ID).getSheets()[0]; }
function log(chat, type, amount, category) {
  sheet().appendRow([
    Utilities.getUuid(),
    new Date().toISOString(),
    type,
    Number(amount),
    category,
    String(chat)
  ]);

  // Si el dashboard ya compartió un saldo absoluto, mantenlo actualizado
  // también cuando el gasto se registra directamente desde Telegram.
  const props = PropertiesService.getScriptProperties();
  const key = 'dashboard_balance_' + String(chat);
  const current = props.getProperty(key);
  if (current !== null) {
    const next = Number(current) + (type === 'income' ? Number(amount) : -Number(amount));
    props.setProperty(key, String(next));
  }
}
function balance(chat) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('dashboard_balance_' + String(chat));
  if (saved !== null && Number.isFinite(Number(saved))) return Number(saved);

  return sheet().getDataRange().getValues()
    .filter(r => String(r[5]) === String(chat))
    .reduce(
      (a, r) => a + (r[2] === 'income' ? Number(r[3]) : -Number(r[3])),
      0
    );
}
function pendingSummary(chat) {
  const rows = sheet().getDataRange().getValues().filter(r => String(r[5])===String(chat) && /pendiente/i.test(r[4]||''));
  if (!rows.length) return 'No tienes movimientos pendientes de clasificar. 🟢';
  const sum = rows.reduce((a,r)=>a+Number(r[3]),0);
  return rows.length + ' pendiente(s) · ' + fmt(sum) + '\nClasifícalos en la app.';
}

/* devuelve movimientos en JSON para la app (?chat=ID) */
function doGet(e) {
  const chat = e && e.parameter ? e.parameter.chat : null;
  const out = sheet().getDataRange().getValues()
    .filter(r => r[0] && (!chat || String(r[5]) === String(chat)))
    .map(r => ({ id:r[0], date:r[1], type:r[2], amount:Number(r[3]), category:r[4] }));
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ── teclados ── */
function mainKb() {
  return { keyboard: [
    [{text:'🍔 Comida'},{text:'🚕 Transporte'},{text:'🎉 Salida'}],
    [{text:'🏠 Servicios'},{text:'💊 Salud'},{text:'🛒 Otro'}],
    [{text:'💰 Ingreso'},{text:'📊 Saldo'},{text:'📋 Pendiente'}]
  ], resize_keyboard:true, is_persistent:true };
}
function catInline() {
  const rows = [];
  for (let i=0;i<CATS.length;i+=3) rows.push(CATS.slice(i,i+3).map(c=>({text:c[0]+' '+c[1], callback_data:'cat:'+c[1]})));
  rows.push([{text:'⏳ Después', callback_data:'cat:Pendiente'}]);
  return { inline_keyboard: rows };
}

/* ── estado temporal por chat ── */
function setPending(chat,o){ CacheService.getScriptCache().put('p_'+chat, JSON.stringify(o), 900); }
function getPending(chat){ const v=CacheService.getScriptCache().get('p_'+chat); return v?JSON.parse(v):null; }
function clearPending(chat){ CacheService.getScriptCache().remove('p_'+chat); }

/* ── parseo "150 super" ── */
function parseAmt(s) {
  const income = s[0]==='+' || /(sueldo|salario|ingreso|cliente|venta|freelance|anticipo|cobr)/i.test(s);
  const m = s.match(/-?\d[\d,]*\.?\d*/); if (!m) return null;
  const amount = Math.abs(parseFloat(m[0].replace(/,/g,''))); if (!amount) return null;
  const rest = (s.slice(0,m.index)+' '+s.slice(m.index+m[0].length)).replace(/^[+\-\s]+/,'').replace(/\s+/g,' ').trim();
  return { amount, rest, income };
}

/* ── Telegram helpers ── */
function reply(chat, text, kb, inline) {
  const p = { chat_id: chat, text: text };
  if (kb) p.reply_markup = kb;
  if (inline) p.reply_markup = inline;
  UrlFetchApp.fetch(API+'sendMessage', { method:'post', contentType:'application/json', payload: JSON.stringify(p) });
}
function edit(chat, mid, text) {
  UrlFetchApp.fetch(API+'editMessageText', { method:'post', contentType:'application/json',
    payload: JSON.stringify({ chat_id:chat, message_id:mid, text:text }) });
}
function answer(id) { UrlFetchApp.fetch(API+'answerCallbackQuery', { method:'post', contentType:'application/json', payload: JSON.stringify({callback_query_id:id}) }); }
function confirm(chat, type, amount, cat) { reply(chat, (type==='income'?'🟢 +':'🔴 −')+fmt(amount)+' · '+cat+'\nSaldo: '+fmt(balance(chat)), mainKb()); }
function fmt(n) { return '$'+Number(n).toLocaleString('es-MX',{maximumFractionDigits:0}); }
function json(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
function ok() { return ContentService.createTextOutput('ok'); }

/* ── ejecuta UNA vez tras publicar ── */
function setup() {
  const url = ScriptApp.getService().getUrl();
  Logger.log(UrlFetchApp.fetch(API+'setWebhook?url='+encodeURIComponent(url)).getContentText());
}