// ==UserScript==
// @name         Dodací list · Tomáš Němec
// @namespace    https://pokorinek.cz/
// @version      3.9.6
// @description  Zvýrazňuje množství nad 1 ks a tiskne čitelný dodací list (dopravce, velké názvy, kódy, množství, adresa) s náhledy produktů. Funguje v seznamu objednávek i v detailu objednávky.
// @author       Tomáš Němec
// @match        https://pokorinek.cz/admin/*
// @match        https://www.pokorinek.cz/admin/*
// @match        https://793879.myshoptet.com/admin/*
// @homepageURL  https://github.com/tomasnemec-git/dodaci-listy
// @updateURL    https://raw.githubusercontent.com/tomasnemec-git/dodaci-listy/main/korinek-dodaci-list.user.js
// @downloadURL  https://raw.githubusercontent.com/tomasnemec-git/dodaci-listy/main/korinek-dodaci-list.user.js
// @noframes
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ------------------------------------------------------------------
    // NASTAVENÍ — upravte podle potřeby
    // ------------------------------------------------------------------
    // Logo vlevo nahoře: adresa obrázku. Prázdné = místo loga nápis „Dodací list“.
    var LOGO_URL = 'https://cdn.myshoptet.com/usr/www.pokorinek.cz/user/logos/pokorinek-logo.jpg';

    var DODAVATEL = [
        '<strong>PRACOVNÍ ODĚVY KOŘÍNEK, s.r.o.</strong>',
        'Bernolákova 1166/5',
        '14200 Praha',
        'Česká republika',
        'IČ: 05015685, DIČ: CZ05015685',
        'obchod@pokorinek.cz',
        'www.pokorinek.cz'
    ];
    var VELIKOST_NAHLEDU_MM = 20;   // velikost obrázku produktu na listu
    var SOUBEZNE_POZADAVKY = 8;     // kolik objednávek načítat najednou

    // Dopravci: na listu se tiskne jen název dopravce (name).
    // Když způsob dopravy zmiňuje víc dopravců (např. „GLS/ALZA/DPD BOX - výdejní místa“),
    // platí ten, který je v názvu uveden jako první.
    // Když skript dopravce nepozná, vytiskne celý název způsobu dopravy ze Shoptetu.
    var DOPRAVCI = [
        { match: /balíkovn|balikovn/i, name: 'Balíkovna' },
        { match: /česká pošta|ceska posta|\bpošta\b|\bposta\b/i, name: 'Česká pošta' },
        { match: /zásilkovn|zasilkovn|packeta/i, name: 'Zásilkovna' },
        { match: /\bppl\b/i, name: 'PPL' },
        { match: /\bdpd\b/i, name: 'DPD' },
        { match: /\bgls\b/i, name: 'GLS' },
        { match: /\bdhl\b/i, name: 'DHL' },
        { match: /we\s*\|\s*do|\bwedo\b/i, name: 'WE|DO' }
    ];

    // Osobní odběr na prodejně: místo způsobu dopravy se nahoře vytiskne jen název prodejny,
    // tak jak je ve Shoptetu (text za „na prodejně“, např. „Letenské náměstí“).
    // Kdybyste chtěl některou prodejnu na listu pojmenovat jinak, přidejte ji sem,
    // např. { match: /letensk/i, name: 'Milady Horákové' }
    var PRODEJNY = [];
    var ODBER_RE = /osobní odběr|osobni odber|vyzvednutí na prodejně|na prodejně/i;
    // Platby, které se platí až při vyzvednutí → pod prodejnou se vytiskne „Nezaplaceno“
    // (platba na prodejně, dobírka, platba při převzetí). Všechno ostatní = „Placeno“.
    var PLATBA_NA_PRODEJNE_RE = /v hotovosti nebo kartou na prodejně|hotovost.*prodejn|kartou na prodejně|dobírk|dobirk|při převzetí|pri prevzeti/i;

    // Adresa, ze které si Shoptet bere náhled objednávky při najetí myší
    var DETAIL_URL = '/admin/action/OrdersListing/GetOrderDetail/?id=';
    // Stránka detailu objednávky (odtud se bere datum vytvoření, když není v seznamu)
    var ORDER_PAGE_URL = '/admin/objednavky-detail/?id=';

    var LS_NAME = 'korinekDL.tiskne';
    var NAZEV = 'Dodací list · Tomáš Němec';

    // Nastavení přepínaná v okénku u ikonky (ukládá se v tomto prohlížeči)
    var LS_SETTINGS = 'korinekDL.nastaveni';
    function getSet(k) {
        var d = { zapnuto: true, konfety: EFEKT_KONFETY, zvyrazneni: ZVYRAZNIT_MNOZSTVI, zvuk: ZVUK, snih: SNIH, svetylka: SVETYLKA };
        try {
            var st = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
            return k in st ? !!st[k] : d[k];
        } catch (e) { return d[k]; }
    }
    function setSet(k, v) {
        try {
            var st = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
            st[k] = !!v;
            localStorage.setItem(LS_SETTINGS, JSON.stringify(st));
        } catch (e) { /* nic */ }
    }
    // Jméno přihlášeného uživatele v hlavičce administrace
    var ADMIN_NAME_SEL = '.headerNavigation__userName';

    // ------------------------------------------------------------------
    // Pomocné funkce
    // ------------------------------------------------------------------
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
    function txt(el) {
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    }
    function linesFromBr(el) {
        if (!el) return [];
        return el.innerHTML.split(/<br\s*\/?>/i).map(function (part) {
            var d = el.ownerDocument.createElement('div');
            d.innerHTML = part;
            return txt(d);
        }).filter(Boolean);
    }
    function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
    function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nic */ } }

    // ------------------------------------------------------------------
    // Datum vytvoření objednávky
    // ------------------------------------------------------------------
    var DATE_RE = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/;
    var LABELED_RE = /(?:datum\s+vytvoření|vytvořen[oa]?|datum\s+objednávky|datum\s+přijetí|objednáno)\s*:?\s*(\d{1,2}\.\s?\d{1,2}\.\s?\d{4}(?:\s+\d{1,2}:\d{2})?)/i;

    function formatDate(s) {
        var m = DATE_RE.exec(s || '');
        if (!m) return '';
        return (+m[1]) + '. ' + (+m[2]) + '. ' + m[3] + (m[4] ? ' ' + (+m[4]) + ':' + m[5] : '');
    }
    function findCreatedDate(text, preferLabel) {
        text = (text || '').replace(/\s+/g, ' ');
        var m = LABELED_RE.exec(text);
        if (m) return formatDate(m[1]);
        if (preferLabel) {
            // bez popisku vezmeme první datum s časem, jinak první datum
            var withTime = /\d{1,2}\.\s?\d{1,2}\.\s?\d{4}\s+\d{1,2}:\d{2}/.exec(text);
            if (withTime) return formatDate(withTime[0]);
        }
        var any = DATE_RE.exec(text);
        return any ? formatDate(any[0]) : '';
    }
    // Detail objednávky: datum vytvoření a výrobci položek
    // (výrobce je v šedém textu pod názvem produktu: „Varianta: …<br>Výrobce: Canis<br>“)
    // převod HTML entit (&#039; &amp; &quot; …) na znaky; textarea nic nespouští
    var entityBox = null;
    function decodeEntities(t) {
        if (!/&[#a-z0-9]+;/i.test(t)) return t;
        entityBox = entityBox || document.createElement('textarea');
        entityBox.innerHTML = t;
        return entityBox.value;
    }
    function htmlText(h) {
        return decodeEntities(h.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    }
    // needDate = false: datum už známe ze seznamu, stránku jen rychle projdeme textově (bez DOMParseru)
    function loadOrderPage(id, needDate, signal) {
        var empty = { created: '', makers: [], ok: false };
        return fetch(ORDER_PAGE_URL + encodeURIComponent(id), { credentials: 'same-origin', signal: signal })
            .then(function (r) { return r.ok ? r.text() : ''; })
            .then(function (html) {
                if (!html) return empty;
                var makers = [];
                html.split(/<tr[\s>]/i).forEach(function (row) {
                    if (!/V(?:ý|&yacute;|&#253;)robce:/.test(row)) return;
                    row = row.split(/<\/tr>/i)[0];
                    var m = /V(?:ý|&yacute;|&#253;)robce:\s*([^<]+)</.exec(row);
                    if (m) makers.push({ text: htmlText(row).replace(/\s+/g, ''), maker: htmlText(m[1]) });
                });
                var created = '';
                if (needDate) {
                    var doc = new DOMParser().parseFromString(html, 'text/html');
                    doc.querySelectorAll('script,style').forEach(function (e) { e.remove(); });
                    var main = doc.querySelector('main, #content, .content, .main') || doc.body;
                    created = findCreatedDate(main ? main.textContent : '', true);
                }
                return { created: created, makers: makers, ok: true };
            })
            .catch(function () { return empty; });
    }

    // Přiřadí výrobce položkám podle kódu produktu (záloha: podle pořadí)
    function applyMakers(o, makers) {
        if (!makers || !makers.length) return;
        var used = [];
        o.items.forEach(function (it, i) {
            var code = (it.code || '').replace(/\s+/g, '');
            var hit = -1;
            if (code) {
                for (var k = 0; k < makers.length; k++) {
                    if (used.indexOf(k) < 0 && makers[k].text.indexOf(code) >= 0) { hit = k; break; }
                }
            }
            if (hit < 0 && makers.length === o.items.length && used.indexOf(i) < 0) hit = i;
            if (hit >= 0) { used.push(hit); it.maker = makers[hit].maker; }
        });
    }

    // Paměť výrobců podle ID produktu – objednávky se známými produkty se pak načítají bez stránky detailu
    var VYROBCI_KEY = 'korinekDL.vyrobci';
    var VYROBCI_PLATNOST = 30 * 24 * 3600 * 1000;      // 30 dní
    var vyrobciCache = null;
    function makersCache() {
        if (vyrobciCache) return vyrobciCache;
        try { vyrobciCache = JSON.parse(localStorage.getItem(VYROBCI_KEY) || '{}') || {}; } catch (e) { vyrobciCache = {}; }
        return vyrobciCache;
    }
    function saveMakersCache() {
        try { localStorage.setItem(VYROBCI_KEY, JSON.stringify(vyrobciCache || {})); } catch (e) { /* plné úložiště */ }
    }
    function cachedMaker(pid) {
        var e = pid && makersCache()[pid];
        return (e && Date.now() - e[1] < VYROBCI_PLATNOST) ? e : null;
    }

    // Když výrobce chybí, pozná se Canis podle tvaru kódu: 4410-002-000-01, 1610-001-100, 5135-007-000-00
    var CANIS_KOD_RE = /^\d{4}-\d{3}-\d{3}(-\d{2,3})?$/;
    function makerOf(it) {
        if (it.maker) return it.maker;
        return CANIS_KOD_RE.test((it.code || '').replace(/\s+/g, '')) ? 'Canis' : '';
    }

    // Sloupec množství může obsahovat víc čísel (červené = není skladem,
    // žluté = zkompletováno, poslední = celkem). Bereme jen poslední číslo a jednotku.
    function parseQty(t) {
        t = (t || '').trim();
        if (!t) return { text: '', num: null };
        // jednotka může obsahovat číslici (m2, m3), ale nesmí jí začínat
        var m = /(\d+(?:[.,]\d+)?)\s*([^\d\s\/|.,][^\s\/|]*)?\s*$/.exec(t);
        if (!m) return { text: t, num: null };
        return {
            text: m[1] + (m[2] ? ' ' + m[2] : ''),
            num: parseFloat(m[1].replace(',', '.'))
        };
    }

    // ------------------------------------------------------------------
    // Rozbor odpovědi GetOrderDetail (HTML fragment)
    // ------------------------------------------------------------------
    function parseOrder(html, id) {
        var doc = new DOMParser().parseFromString('<div id="root">' + html + '</div>', 'text/html');
        var root = doc.getElementById('root');
        var q = function (sel) { return root.querySelector(sel); };

        var order = {
            id: id,
            number: txt(q('.preview-item-number')),
            customer: txt(q('.preview-item-customer a')),
            email: txt(q('.preview-item-email a')),
            phone: txt(q('.preview-item-phone')),
            address: linesFromBr(q('.preview-item-address')),
            shipping: txt(q('.preview-item-shipping')),
            payment: txt(q('.preview-item-blank')),
            status: txt(q('.preview-item-status')),
            total: txt(q('.preview-price .green')) || txt(q('.preview-price')).replace(/^.*?:\s*/, ''),
            created: '',
            items: [],
            extras: []
        };

        root.querySelectorAll('table tbody tr').forEach(function (tr) {
            var tds = tr.querySelectorAll('td');
            if (tds.length < 6) return;
            var img = tds[0].querySelector('img');
            var code = txt(tds[1]);
            var link = tds[2].querySelector('a');
            var qty = parseQty(txt(tds[4]));
            var price = txt(tds[5]);

            if (!code && !img && !qty.text) {
                order.extras.push({ name: txt(tds[2]), price: price });
                return;
            }

            var nameCell = link || tds[2];
            var variant = txt(nameCell.querySelector('.grey'));
            var clone = nameCell.cloneNode(true);
            clone.querySelectorAll('.grey').forEach(function (e) { e.remove(); });

            order.items.push({
                img: img ? img.getAttribute('src') : '',
                code: code,
                pid: (/[?&]id=(\d+)/.exec(link ? link.getAttribute('href') || '' : '') || [])[1] || '',
                name: txt(clone),
                variant: variant.replace(/^Varianta:\s*/i, ''),
                qty: qty.text,
                qtyNum: qty.num,
                price: price
            });
        });

        // Když se doručovací adresa liší od fakturační, Shoptet před ni dává popisek
        // „Doručovací adresa“ (na stejném řádku jako jméno). Popisek oddělíme.
        order.deliveryAddress = false;
        if (order.address.length) {
            var first = order.address[0].replace(/^doručovací adresa\s*:?\s*/i, '');
            if (first !== order.address[0]) {
                order.deliveryAddress = true;
                if (first) order.address[0] = first; else order.address.shift();
            }
        }

        return order;
    }

    function loadOrder(job) {
        // náhled objednávky a stránka detailu (kvůli výrobcům) se stahují současně;
        // když jsou všichni výrobci v paměti, stahování detailu se zruší
        var ctrl = window.AbortController ? new AbortController() : null;
        var page = loadOrderPage(job.id, !job.created, ctrl ? ctrl.signal : undefined);
        return fetch(DETAIL_URL + encodeURIComponent(job.id), {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
        }).then(function (html) {
            var o = parseOrder(html, job.id);
            var known = o.items.every(function (it) { return cachedMaker(it.pid); });
            if (known && job.created && ctrl) {
                ctrl.abort();
                o.created = job.created;
                o.items.forEach(function (it) { it.maker = decodeEntities(cachedMaker(it.pid)[0]); });
                return o;
            }
            return page.then(function (pg) {
                o.created = job.created || pg.created;
                applyMakers(o, pg.makers);
                if (pg.ok) {
                    var c = makersCache(), now = Date.now();
                    o.items.forEach(function (it) { if (it.pid) c[it.pid] = [it.maker || '', now]; });
                    saveMakersCache();
                } else {
                    o.items.forEach(function (it) { var e = cachedMaker(it.pid); if (e && !it.maker) it.maker = decodeEntities(e[0]); });
                }
                return o;
            });
        });
    }

    function loadAll(jobs, onProgress) {
        var results = new Array(jobs.length);
        var next = 0, done = 0;
        function worker() {
            if (next >= jobs.length) return Promise.resolve();
            var i = next++;
            return loadOrder(jobs[i]).then(function (o) {
                results[i] = o;
            }, function (err) {
                results[i] = { id: jobs[i].id, error: err.message };
            }).then(function () {
                onProgress(++done, jobs.length);
                return worker();
            });
        }
        var workers = [];
        for (var w = 0; w < Math.min(SOUBEZNE_POZADAVKY, jobs.length); w++) workers.push(worker());
        return Promise.all(workers).then(function () { return results; });
    }

    // ------------------------------------------------------------------
    // Sestavení tiskové stránky
    // ------------------------------------------------------------------
    function storeFromShipping(shipping) {
        if (!ODBER_RE.test(shipping || '')) return null;
        for (var i = 0; i < PRODEJNY.length; i++) {
            if (PRODEJNY[i].match.test(shipping)) return PRODEJNY[i].name;
        }
        // neznámá prodejna: vezmeme text za „na prodejně“
        var m = /na prodejně\s+(.+)$/i.exec(shipping);
        return m ? m[1] : shipping;
    }

    // 'unpaid' = platba na prodejně, 'paid' = jakákoli jiná platba, null = platbu se nepodařilo najít
    function storePaymentState(o) {
        // řádek dopravy („Osobní odběr na prodejně …“) není platba;
        // pozor: platba „V hotovosti nebo kartou na prodejně“ taky obsahuje „na prodejně“
        var payments = o.extras.filter(function (x) {
            return x.name && x.name !== o.shipping && !/osobní odběr|osobni odber/i.test(x.name);
        });
        if (!payments.length) return null;
        return payments.some(function (x) { return PLATBA_NA_PRODEJNE_RE.test(x.name); }) ? 'unpaid' : 'paid';
    }

    function headerBox(o) {
        var store = storeFromShipping(o.shipping);
        if (!store) return carrierBanner(o.shipping);
        var size = store.length <= 12 ? 26 : store.length <= 18 ? 21 : 16;
        return '<div class="carrier store">' +
            '<span class="carrier-name" style="font-size:' + size + 'pt">' + esc(store) + '</span>' +
            (function () {
                var st = storePaymentState(o);
                if (st === 'unpaid') return '<span class="paystate unpaid">Nezaplaceno</span>';
                if (st === 'paid') return '<span class="paystate">Placeno</span>';
                return '';
            })() +
            '</div>';
    }

    // dopravce, jehož název je ve způsobu dopravy nejdřív
    function carrierFromShipping(shipping) {
        var best = null, bestPos = Infinity;
        DOPRAVCI.forEach(function (c) {
            var m = c.match.exec(shipping || '');
            if (m && m.index < bestPos) { best = c; bestPos = m.index; }
        });
        return best;
    }

    function carrierBanner(shipping) {
        var c = carrierFromShipping(shipping);
        var label = c ? c.name : (shipping || 'Doprava neuvedena');
        var size = label.length <= 12 ? 26 : label.length <= 18 ? 21 : label.length <= 28 ? 16 : 12;
        return '<div class="carrier">' +
            '<span class="carrier-name" style="font-size:' + size + 'pt">' + esc(label) + '</span>' +
            '</div>';
    }

    // „Položek: 3 · Kusů celkem: 7“ (doprava a platba se nepočítají)
    function countText(o) {
        var lines = o.items.length;
        var pcs = o.items.reduce(function (a, it) { return a + (it.qtyNum || 0); }, 0);
        pcs = Math.round(pcs * 100) / 100;
        return 'Položek: <b>' + lines + '</b> · Kusů celkem: <b>' + String(pcs).replace('.', ',') + '</b>';
    }

    function renderOrder(o, info) {
        if (o.error) {
            return '<section class="dl" data-no="ID ' + esc(o.id) + '"><h1>Objednávku (ID ' + esc(o.id) +
                ') se nepodařilo načíst</h1><p>' + esc(o.error) + '</p></section>';
        }

        var warn = o.items.length ? '' :
            '<div class="warn">POZOR: u této objednávky se nenašly žádné položky. ' +
            'Zkontrolujte ji v administraci, list nemusí být úplný.</div>';

        var rows = o.items.map(function (it) {
            return '<tr class="item">' +
                '<td class="img">' + (it.img ? '<img src="' + esc(it.img) + '" alt="">' : '') + '</td>' +
                '<td class="prod">' +
                    '<div class="name">' + esc(it.name) + '</div>' +
                    (it.variant ? '<div class="var">' + esc(it.variant) + '</div>' : '') +
                    (it.code ? '<div class="code">Kód: <b>' + esc(it.code) + '</b></div>' : '') +
                    (makerOf(it) ? '<div class="code"><b>' + esc(makerOf(it)) + '</b></div>' : '') +
                '</td>' +
                '<td class="qty' + (it.qtyNum === 1 ? '' : ' multi') + '"><span>' + esc(it.qty) + '</span></td>' +
                '<td class="price">' + esc(it.price) + '</td>' +
                '</tr>';
        }).join('');

        var extras = o.extras.map(function (x) {
            return '<tr class="extra"><td></td><td class="prod">' + esc(x.name) + '</td><td></td>' +
                '<td class="price">' + esc(x.price) + '</td></tr>';
        }).join('');

        return '<section class="dl" data-no="' + esc(o.number || ('ID ' + o.id)) + '">' +
            '<header>' +
                '<div class="shop">' +
                    (LOGO_URL
                        ? '<img class="logo" src="' + esc(LOGO_URL) + '" alt="PRACOVNÍ ODĚVY KOŘÍNEK">'
                        : '<span class="doc">Dodací list</span>') +
                '</div>' +
                headerBox(o) +
                '<div class="ordno">' + esc(o.number || ('ID ' + o.id)) + '</div>' +
            '</header>' +
            warn +
            '<div class="parties">' +
                '<div class="supplier"><div class="lbl">Dodavatel</div>' + DODAVATEL.join('<br>') + '</div>' +
                '<div class="recipient"><div class="lbl">Příjemce' +
                    (o.deliveryAddress ? ' — <b>doručovací adresa</b>' : '') + '</div>' +
                    '<div class="addr">' + o.address.map(esc).join('<br>') + '</div>' +
                    '<div class="contact">' +
                        (o.phone ? 'Tel.: ' + esc(o.phone) + '<br>' : '') +
                        (o.email ? 'E-mail: ' + esc(o.email) : '') +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div class="meta">' +
                '<span>Objednáno: <b>' + esc(o.created || '—') + '</b></span>' +
                (o.payment ? '<span>Platba: <b>' + esc(o.payment) + '</b></span>' : '') +
                '<span>Vystavil(a): <b>' + esc(info.printedBy || '—') + '</b></span>' +
                '<span>Vytištěno: <b>' + esc(info.printedAt) + '</b></span>' +
            '</div>' +
            '<table class="items">' +
                '<thead><tr><th></th><th>Položka</th><th>Množství</th><th>Cena</th></tr></thead>' +
                '<tbody>' + rows + extras + '</tbody>' +
            '</table>' +
            '<div class="total">' +
                '<span class="count">' + countText(o) + '</span>' +
                '<span>K zaplacení: <b>' + esc(o.total) + '</b></span>' +
            '</div>' +
            '</section>';
    }

    var CSS = [
        '@page { size: A4; margin: 10mm; }',
        '* { box-sizing: border-box; }',
        'html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
        'body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; }',
        // stránky skládá skript sám (kvůli patičce Strana 1/2 u každé objednávky zvlášť)
        '.page { width: 190mm; height: 276mm; display: flex; flex-direction: column; overflow: hidden; page-break-after: always; break-after: page; }',
        '.page:last-child { page-break-after: auto; break-after: auto; }',
        '.page-body { flex: 1 1 auto; overflow: hidden; }',
        '.page-foot { flex: 0 0 6mm; display: grid; grid-template-columns: 1fr auto 1fr; align-items: end; font-size: 8pt; color: #888; border-top: 1px solid #ccc; }',
        '.page-foot span:nth-child(2) { text-align: center; }',
        '.page-foot span:nth-child(3) { text-align: right; }',
        'header { display: flex; justify-content: space-between; align-items: center; gap: 4mm; padding-bottom: 3mm; border-bottom: 2px solid #000; }',
        '.shop { flex: 1; display: flex; flex-direction: column; justify-content: center; }',
        '.shop .logo { display: block; height: 18mm; max-width: 50mm; object-fit: contain; object-position: left center; font-size: 9pt; font-weight: bold; }',
        '.shop .doc { font-size: 15pt; font-weight: bold; }',
        '.ordno { flex: 1; text-align: right; font-size: 18pt; font-weight: bold; }',
        '.carrier { flex: 1.2; height: 18mm; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; border: 2px solid #000; border-radius: 2mm; padding: 0 3mm; overflow: hidden; }',
        '.carrier-name { display: block; font-weight: bold; line-height: 1.1; }',
        '.paystate { display: block; font-size: 13pt; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; margin-top: 0.5mm; }',
        '.parties { display: flex; gap: 6mm; margin-top: 3mm; }',
        '.supplier { flex: 1; font-size: 9pt; line-height: 1.35; border: 1px solid #999; border-radius: 2mm; padding: 2.5mm; }',
        '.recipient { flex: 1.2; border: 2px solid #000; border-radius: 2mm; padding: 2.5mm; }',
        '.lbl { font-size: 7pt; color: #444; margin-bottom: 1mm; }',
        '.addr { font-size: 10.5pt; font-weight: bold; line-height: 1.35; }',
        '.contact { font-size: 9pt; margin-top: 1.5mm; }',
        '.meta { display: flex; justify-content: space-between; gap: 4mm; flex-wrap: wrap; font-size: 8.5pt; margin: 3mm 0; }',
        'table.items { width: 100%; border-collapse: collapse; }',
        'table.items th { text-align: left; font-size: 7.5pt; border-bottom: 1px solid #000; padding: 1mm; }',
        'table.items td { border-bottom: 1px solid #ccc; padding: 1.5mm 1mm; vertical-align: top; }',
        'tr.item { page-break-inside: avoid; break-inside: avoid; }',
        'table.items tbody tr:last-child td { border-bottom: 0; }',
        'td.img { width: ' + (VELIKOST_NAHLEDU_MM + 2) + 'mm; }',
        'td.img img { width: ' + VELIKOST_NAHLEDU_MM + 'mm; height: ' + VELIKOST_NAHLEDU_MM + 'mm; object-fit: contain; display: block; }',
        'table.items td.prod { padding-right: 6mm; }',
        '.name { font-size: 12pt; font-weight: bold; line-height: 1.25; }',
        '.var { font-size: 11pt; margin-top: 0.5mm; }',
        '.code { font-size: 11pt; margin-top: 0.5mm; }',
        'td.qty { font-size: 14pt; font-weight: bold; white-space: nowrap; width: 22mm; }',
        'td.qty.multi span { display: inline-block; border: 2.5px solid #000; border-radius: 999px; padding: 0.5mm 2.5mm; margin: -1.2mm 0 0 -2.8mm; }',
        '.warn { border: 2px solid #000; padding: 2mm 3mm; margin-top: 3mm; font-size: 11pt; font-weight: bold; }',
        'td.price { font-size: 9pt; white-space: nowrap; text-align: right; width: 24mm; }',
        'tr.extra td { font-size: 9pt; border-bottom: 0; padding-top: 0.8mm; padding-bottom: 0.8mm; }',
        '.total { display: flex; justify-content: space-between; align-items: baseline; font-size: 14pt; margin-top: 3mm; }',
        '.total .count { font-size: 11pt; }'
    ].join('\n');

    function buildHtml(orders, info) {
        return '<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8">' +
            '<base href="' + esc(location.origin + '/') + '">' +
            '<title>Dodací list</title><style>' + CSS + '</style></head><body>' +
            orders.map(function (o) { return renderOrder(o, info); }).join('') +
            '</body></html>';
    }

    // Rozdělí každou objednávku na stránky A4 a na každou stránku dá patičku
    // „Objednávka … / Strana 1/2“ (číslováno pro každou objednávku zvlášť).
    function paginate(doc) {
        function overflows(body) { return body.scrollHeight > body.clientHeight + 1; }

        Array.prototype.slice.call(doc.querySelectorAll('section.dl')).forEach(function (sec) {
            var no = sec.getAttribute('data-no') || '';
            var pages = [], body, tbody;
            var srcTable = sec.querySelector('table.items');

            function startPage() {
                var page = doc.createElement('div');
                page.className = 'page';
                body = doc.createElement('div');
                body.className = 'page-body';
                var foot = doc.createElement('div');
                foot.className = 'page-foot';
                page.appendChild(body);
                page.appendChild(foot);
                sec.parentNode.insertBefore(page, sec);
                pages.push(page);
                tbody = null;
            }
            function ensureTable() {
                if (tbody) return;
                var t = srcTable.cloneNode(false);
                if (pages.length === 1) t.appendChild(srcTable.querySelector('thead').cloneNode(true));
                tbody = doc.createElement('tbody');
                t.appendChild(tbody);
                body.appendChild(t);
            }
            // přidá prvek; když se nevejde a stránka už něco obsahuje, dá ho na novou stránku
            function place(el, intoTable) {
                if (intoTable) { ensureTable(); tbody.appendChild(el); } else { body.appendChild(el); }
                if (!overflows(body)) return;
                var alone = intoTable ? (tbody.children.length === 1 && body.children.length === 1)
                                      : body.children.length === 1;
                if (alone) return;
                el.parentNode.removeChild(el);
                if (tbody && !tbody.children.length) { tbody.parentNode.remove(); tbody = null; }
                startPage();
                if (intoTable) { ensureTable(); tbody.appendChild(el); } else { body.appendChild(el); }
            }

            startPage();
            Array.prototype.slice.call(sec.children).forEach(function (child) {
                if (child === srcTable) {
                    Array.prototype.slice.call(srcTable.querySelectorAll('tbody > tr')).forEach(function (tr) {
                        place(tr, true);
                    });
                    tbody = null;
                } else {
                    place(child, false);
                }
            });
            sec.remove();

            pages.forEach(function (pg, i) {
                var foot = pg.querySelector('.page-foot');
                foot.innerHTML = '<span></span><span>www.pokorinek.cz</span><span></span>';
                foot.firstChild.textContent = 'Objednávka ' + no;
                foot.lastChild.textContent = 'Strana ' + (i + 1) + '/' + pages.length;
            });
        });
    }

    function printOrders(orders) {
        var now = new Date();
        var info = {
            printedAt: now.getDate() + '. ' + (now.getMonth() + 1) + '. ' + now.getFullYear() + ' ' +
                now.getHours() + ':' + ('0' + now.getMinutes()).slice(-2),
            printedBy: printerName()
        };
        var html = buildHtml(orders, info);
        recordPrint(orders);

        var old = document.getElementById('kdl-frame');
        if (old) old.remove();
        var frame = document.createElement('iframe');
        frame.id = 'kdl-frame';
        // rám musí mít šířku A4, aby šlo změřit, co se vejde na stránku
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;visibility:hidden;';
        document.body.appendChild(frame);

        var fdoc = frame.contentDocument;
        fdoc.open();
        fdoc.write(html);
        fdoc.close();

        var imgs = Array.prototype.slice.call(fdoc.images);
        var waits = imgs.map(function (img) {
            return img.complete ? Promise.resolve() : new Promise(function (res) {
                img.onload = img.onerror = res;
            });
        });
        var timeout = new Promise(function (res) { setTimeout(res, 8000); });
        Promise.race([Promise.all(waits), timeout]).then(function () {
            paginate(fdoc);
            frame.contentWindow.focus();
            frame.contentWindow.print();
        });
    }

    // ------------------------------------------------------------------
    // Zjištění, které objednávky tisknout
    // ------------------------------------------------------------------
    function idFromHref(href) {
        var m = /[?&]id=(\d+)/.exec(href || '');
        return m ? m[1] : null;
    }

    function isDetailPage() {
        return /\/admin\/objednavky-detail\//.test(location.pathname) && idFromHref(location.search);
    }

    // Přehled objednávek (/admin/prehled-objednavek/), i s filtry a stránkováním v adrese.
    // Úvodní stránka administrace a jiné stránky s odkazy na objednávky se nepočítají.
    function isListPage() {
        return /^\/admin\/prehled-objednavek\//.test(location.pathname);
    }

    function jobsFromList() {
        var jobs = [], seen = {};
        document.querySelectorAll('table input[type="checkbox"]:checked').forEach(function (cb) {
            var tr = cb.closest('tr');
            if (!tr || tr.closest('thead')) return;
            var link = tr.querySelector('a[href*="objednavky-detail"]');
            var id = link ? idFromHref(link.getAttribute('href')) : null;
            if (!id && /^\d+$/.test(cb.value)) id = cb.value;
            if (!id || seen[id]) return;
            seen[id] = true;
            jobs.push({ id: id, created: findCreatedDate(tr.textContent, true) });
        });
        return jobs;
    }

    function jobsFromDetail() {
        var main = document.querySelector('main, #content, .content, .main') || document.body;
        return [{ id: idFromHref(location.search), created: findCreatedDate(main.innerText || main.textContent, true) }];
    }

    // ------------------------------------------------------------------
    // Tlačítko a jméno tiskaře
    // ------------------------------------------------------------------
    var btn;
    var LABEL = '🖨 Dodací listy';

    // Plynulá změna nápisu: tlačítko se roztáhne / zúží na novou šířku
    // a text se mezitím krátce prolne (žádné skákání)
    function morphLabel(b, html) {
        if (!b.isConnected || !b.innerHTML || b.innerHTML === html) { b.innerHTML = html; return; }
        // šířka bez vlivu zvětšení při najetí myší (transform), jinak by na konci poskočila
        var w = function () { return parseFloat(getComputedStyle(b).width); };
        var from = w();
        // vypnout jen animaci šířky (kvůli měření); posun a stín po stisku musí doběhnout plynule,
        // jinak by tlačítko poskočilo
        b.style.transition = BTN_TRANSITION_BEZ_SIRKY;
        b.style.width = '';
        b.innerHTML = html;
        var to = w();
        b.style.width = from + 'px';
        void b.offsetWidth;   // potvrdit výchozí šířku
        b.style.transition = BTN_TRANSITION;
        b.style.width = to + 'px';
        var inner = b.children;
        for (var i = 0; i < inner.length; i++) {
            inner[i].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
        }
        clearTimeout(b._morphT);
        b._morphT = setTimeout(function () { b.style.width = ''; }, 320);
    }

    function setBtn(label, busy) {
        delete btn.dataset.loading;
        if (label === LABEL) {
            // ikonka tiskárny a text s mezerou mezi nimi
            morphLabel(btn, '<span aria-hidden="true">🖨</span><span>Dodací listy</span>');
        } else {
            morphLabel(btn, '<span>' + esc(label) + '</span>');
        }
        btn.disabled = !!busy;
        btn.style.opacity = busy ? '0.7' : '1';
        btn.style.cursor = busy ? 'progress' : 'pointer';
        if (btn._rest) btn._rest();
    }

    // Průběh načítání: tlačítko se na „Načítám …“ přepne jen jednou, pak se mění
    // už jen číslo uvnitř (bez prolínání), a číslo má pevnou šířku → nic neproblikává
    function setProgress(done, total) {
        var cnt = btn.querySelector('.kdl-cnt');
        var text = done + '/' + total;
        if (cnt && btn.dataset.loading === String(total)) {
            cnt.textContent = text;
            return;
        }
        var w = String(total).length * 2 + 1;   // např. „50/50“ = 5 znaků
        btn.dataset.loading = String(total);
        morphLabel(btn, '<span>Načítám <span class="kdl-cnt" style="display:inline-block;min-width:' + w + 'ch;' +
            'text-align:center;font-variant-numeric:tabular-nums;">' + text + '</span>…</span>');
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.style.cursor = 'progress';
        if (btn._rest) btn._rest();
    }

    function adminName() {
        return txt(document.querySelector(ADMIN_NAME_SEL));
    }
    function printerName() {
        return adminName() || lsGet(LS_NAME);
    }

    function askName() {
        var n = window.prompt('Kdo tiskne? Jméno se bude tisknout na dodací list (v tomto prohlížeči se zapamatuje).', lsGet(LS_NAME));
        if (n !== null) lsSet(LS_NAME, n.trim());
        return n !== null;
    }

    // ------------------------------------------------------------------
    // Zvuky (vytváří je prohlížeč, žádné soubory)
    //   'pop'  = Pop a třpyt   → tlačítko Dodací listy
    //   'tada' = Tú-dú         → tlačítko Štítky
    //   'klik' = Tichý klik    → ikonka v horní liště
    //   'bwomp' = Bwomp        → zamítnutí (nic není zaškrtnuté, slzy)
    // ------------------------------------------------------------------
    var ZVUK = true;               // false = bez zvuku (výchozí stav přepínače)
    var HLASITOST = 0.5;           // 0 až 1
    var audioCtx = null;

    function playSound(kind) {
        if (!getSet('zapnuto') || !getSet('zvuk')) return;
        try {
            if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            if (audioCtx.state === 'suspended') audioCtx.resume();
            var c = audioCtx, t = c.currentTime + 0.02;
            var out = c.createGain();
            out.gain.value = HLASITOST * 0.6;
            out.connect(c.destination);

            var tone = function (type, f0, f1, start, dur, peak) {
                var o = c.createOscillator(), g = c.createGain();
                o.type = type;
                o.frequency.setValueAtTime(f0, start);
                if (f1) o.frequency.exponentialRampToValueAtTime(f1, start + dur * 0.6);
                g.gain.setValueAtTime(0.0001, start);
                g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
                g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
                o.connect(g); g.connect(out);
                o.start(start); o.stop(start + dur + 0.02);
            };
            var whoosh = function (start, dur, fFrom, fTo, peak) {
                var n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
                for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
                var src = c.createBufferSource(); src.buffer = buf;
                var f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
                f.frequency.setValueAtTime(fFrom, start);
                f.frequency.exponentialRampToValueAtTime(fTo, start + dur);
                var g = c.createGain();
                g.gain.setValueAtTime(0.0001, start);
                g.gain.exponentialRampToValueAtTime(peak, start + dur * 0.4);
                g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
                src.connect(f); f.connect(g); g.connect(out);
                src.start(start); src.stop(start + dur);
            };

            if (kind === 'tada') {
                whoosh(t, 0.32, 400, 4000, 0.5);
                [523.25, 659.25, 783.99].forEach(function (f, i) { tone('triangle', f, 0, t + 0.22 + i * 0.07, 0.25, 0.35); });
                tone('sine', 1046.5, 0, t + 0.43, 0.6, 0.4);
                tone('triangle', 1569.75, 0, t + 0.43, 0.4, 0.08);
            } else if (kind === 'bwomp') {
                // měkké padající žuchnutí (zamítnutí)
                var bw = function (type, f0, f1, dur, peak) {
                    var o = c.createOscillator(), g = c.createGain();
                    o.type = type;
                    o.frequency.setValueAtTime(f0, t);
                    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.85);
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
                    g.gain.setValueAtTime(peak, t + dur * 0.6);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
                    o.connect(g); g.connect(out);
                    o.start(t); o.stop(t + dur + 0.02);
                };
                bw('sine', 300, 90, 0.35, 0.8);
                bw('triangle', 150, 60, 0.3, 0.25);
            } else if (kind === 'klik') {
                tone('sine', 1200, 600, t, 0.06, 0.6);
                tone('sine', 1800, 0, t + 0.035, 0.08, 0.15);
            } else {   // 'pop'
                tone('sine', 280, 900, t, 0.12, 0.9);
                [1568, 2093, 2637, 3136].forEach(function (f, i) { tone('triangle', f, 0, t + 0.07 + i * 0.045, 0.35, 0.18); });
            }
        } catch (e) { /* zvuk není podstatný */ }
    }

    // ------------------------------------------------------------------
    // Slzy: když nejsou zaškrtnuté objednávky, z tlačítka vystřelí brečící emoji
    // a pak pomalu stékají rovně dolů a mizí
    // ------------------------------------------------------------------
    var SLZY = ['😢', '😭', '😿', '🥲', '😥'];

    function tears(el) {
        if (!getSet('zapnuto') || !getSet('konfety')) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var r = el.getBoundingClientRect();
        var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        var count = 14;
        for (var i = 0; i < count; i++) {
            var e = document.createElement('div');
            e.textContent = SLZY[Math.floor(Math.random() * SLZY.length)];
            var size = 22 + Math.random() * 14;
            e.style.cssText = 'position:fixed;left:' + (cx - size / 2) + 'px;top:' + (cy - size / 2) + 'px;' +
                'font-size:' + size + 'px;line-height:1;pointer-events:none;z-index:100000;will-change:transform,opacity;';
            document.body.appendChild(e);

            // výstřel doleva nahoru (tlačítko je vpravo dole)
            var angle = Math.PI * (0.95 + Math.random() * 0.6);
            var dist = 90 + Math.random() * 260;
            var dx = Math.cos(angle) * dist;
            var dy = Math.sin(angle) * dist - 60 - Math.random() * 120;
            var fall = 140 + Math.random() * 180;          // jak daleko steče dolů
            var dur = 3200 + Math.random() * 1200;
            var rot = (Math.random() - 0.5) * 30;

            var anim = e.animate([
                { transform: 'translate(0,0) scale(.4)', opacity: 0, easing: 'cubic-bezier(.2,.8,.3,1)' },
                { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(1) rotate(' + rot + 'deg)', opacity: 1, offset: 0.14, easing: 'linear' },
                { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(1) rotate(' + rot + 'deg)', opacity: 1, offset: 0.24, easing: 'cubic-bezier(.45,0,.55,1)' },
                // stékání: jen svisle dolů, vodorovná poloha se už nemění
                { transform: 'translate(' + dx + 'px,' + (dy + fall) + 'px) scale(.95) rotate(' + rot + 'deg)', opacity: 0 }
            ], { duration: dur, fill: 'forwards' });
            anim.onfinish = (function (node) { return function () { node.remove(); }; })(e);
        }
    }

    // ------------------------------------------------------------------
    // Vánoční girlanda se světýlky a koulemi zavěšená pod horní lištou administrace
    // ------------------------------------------------------------------
    var SVETYLKA = true;          // false = bez světýlek (výchozí stav přepínače)
    var SVETYLKA_BARVY = ['#ff4545', '#ffc928', '#35d05a', '#3f8cff', '#ff8a1f', '#d66bff'];

    // horní tmavá lišta administrace (logo Shoptet, hledání, uživatel)
    function findStatusBar() {
        var h = document.querySelector('header.pageGrid__header') || document.querySelector('header.header');
        return (h && h.getBoundingClientRect().width > 200) ? h : null;
    }

    function ensureLightsStyle() {
        if (document.getElementById('kdl-lights-style')) return;
        var st = document.createElement('style');
        st.id = 'kdl-lights-style';
        st.textContent =
            '@keyframes kdl-twinkle { 0%,100% { opacity: 1; } 50% { opacity: .3; } }' +
            '#kdl-lights { position: fixed; pointer-events: none; z-index: 50; }' +
            '#kdl-lights .tw { animation: kdl-twinkle 1.8s ease-in-out infinite; }' +
            '@media (prefers-reduced-motion: reduce) { #kdl-lights .tw { animation: none; } }';
        document.head.appendChild(st);
    }

    // pevné „náhodné“ číslo, aby se při překreslení drát neměnil
    function lightsRnd(seed) {
        return function () {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };
    }

    function updateLights() {
        var old = document.getElementById('kdl-lights');
        if (!getSet('zapnuto') || !getSet('svetylka')) { if (old) old.remove(); return; }
        var bar = findStatusBar();
        if (!bar) { if (old) old.remove(); return; }
        var r = bar.getBoundingClientRect();
        var left = Math.round(r.left), top = Math.round(r.bottom);
        var w = Math.round(r.width);
        var key = String(w);
        if (old && old.dataset.key === key) {          // jen posunout (lišta se může při rolování posouvat)
            old.style.left = left + 'px'; old.style.top = (top - 4) + 'px';
            return;
        }
        if (old) old.remove();
        ensureLightsStyle();

        var H = 46;
        var box = document.createElement('div');
        box.id = 'kdl-lights';
        box.dataset.key = key;
        box.style.left = left + 'px';
        box.style.top = (top - 4) + 'px';   // girlanda zavěšená na spodní hraně lišty
        box.style.width = w + 'px';
        box.style.height = H + 'px';

        // bod na oblouku girlandy (kvadratická křivka y0 → prověšení → y0)
        var y0 = 3, rnd = lightsRnd(99);
        function bod(a, t) {
            var cx = (a.x0 + a.x1) / 2, cy = y0 + 2 * a.d;
            return { x: (1 - t) * (1 - t) * a.x0 + 2 * (1 - t) * t * cx + t * t * a.x1,
                     y: (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y0 };
        }
        var n = Math.max(2, Math.round(w / 160)), step = w / n, arcs = [], i;
        for (i = 0; i < n; i++) arcs.push({ x0: i * step, x1: (i + 1) * step, d: 13 + (rnd() - .5) * 4 });

        var defs = '<radialGradient id="kdl-svetlo"><stop offset="0" stop-color="#fff4d2"/><stop offset=".25" stop-color="#ffd27a"/>' +
            '<stop offset="1" stop-color="#ffb02e" stop-opacity="0"/></radialGradient>';
        SVETYLKA_BARVY.forEach(function (c, k) {
            defs += '<radialGradient id="kdl-koule' + k + '" cx="35%" cy="32%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity=".9"/>' +
                '<stop offset=".22" stop-color="' + c + '"/><stop offset="1" stop-color="' + c + '"/></radialGradient>';
        });

        // chvojí: krátké jehličky v několika odstínech zelené
        var zelene = ['#1f5a2a', '#2c7a37', '#17451f', '#3b8f45'], jehli = '', svetla = '', koule = '';
        arcs.forEach(function (a) {
            for (var t = 0; t <= 1.0001; t += .012) {
                var q = bod(a, t);
                for (var k = 0; k < 3; k++) {
                    var ang = rnd() * Math.PI * 2, len = 4 + rnd() * 5;
                    var ox = q.x + (rnd() - .5) * 4, oy = q.y + (rnd() - .5) * 4;
                    jehli += '<line x1="' + ox.toFixed(1) + '" y1="' + oy.toFixed(1) + '" x2="' + (ox + Math.cos(ang) * len).toFixed(1) +
                        '" y2="' + (oy + Math.sin(ang) * len * .7).toFixed(1) + '" stroke="' + zelene[(rnd() * 4) | 0] + '"/>';
                }
            }
            // drobná teplá světýlka v chvojí
            [.12, .3, .5, .7, .88].forEach(function (t) {
                var q = bod(a, t + (rnd() - .5) * .05), y = q.y + (rnd() - .5) * 4;
                svetla += '<g class="tw" style="animation-delay:-' + (rnd() * 3).toFixed(2) + 's;animation-duration:' + (1.8 + rnd() * 1.6).toFixed(2) + 's">' +
                    '<circle cx="' + q.x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="6" fill="url(#kdl-svetlo)"/>' +
                    '<circle cx="' + q.x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="1.3" fill="#fff4d2"/></g>';
            });
        });
        // lesklé koule zavěšené uprostřed oblouků
        arcs.forEach(function (a, j) {
            var q = bod(a, .5), k = j % SVETYLKA_BARVY.length, len = 7 + (j % 2) * 5, x = q.x.toFixed(1);
            koule += '<line x1="' + x + '" y1="' + (q.y + 3).toFixed(1) + '" x2="' + x + '" y2="' + (q.y + 3 + len).toFixed(1) + '" stroke="#c9a54a" stroke-width=".8"/>' +
                '<rect x="' + (q.x - 2.2).toFixed(1) + '" y="' + (q.y + 2 + len).toFixed(1) + '" width="4.4" height="3" rx=".8" fill="#d8b85a"/>' +
                '<circle cx="' + x + '" cy="' + (q.y + 11 + len).toFixed(1) + '" r="7" fill="url(#kdl-koule' + k + ')"/>';
        });

        box.innerHTML = '<svg width="' + w + '" height="' + H + '" style="position:absolute;left:0;top:0;overflow:visible">' +
            '<defs>' + defs + '</defs><g stroke-width="1.3" stroke-linecap="round">' + jehli + '</g>' + svetla + koule + '</svg>';
        document.body.appendChild(box);
    }
    window.addEventListener('resize', function () { updateLights(); });
    var lightsRaf = 0;
    window.addEventListener('scroll', function () {
        if (lightsRaf) return;
        lightsRaf = requestAnimationFrame(function () { lightsRaf = 0; updateLights(); });
    }, { passive: true });

    // ------------------------------------------------------------------
    // Sníh: po načtení detailu objednávky padají vločky (6 s), pak plynule zmizí
    // ------------------------------------------------------------------
    var SNIH = true;              // false = bez sněhu (výchozí stav přepínače)
    var SNIH_DELKA_MS = 6000;

    function snow() {
        if (!getSet('zapnuto') || !getSet('snih')) return;
        if (!isDetailPage()) return;   // sněží jen v detailu objednávky
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var dpr = window.devicePixelRatio || 1;
        var canvas = document.createElement('canvas');
        canvas.id = 'kdl-snow';
        canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:99998;';
        document.body.appendChild(canvas);
        var ctx = canvas.getContext('2d');
        var W, H;
        function resize() {
            W = window.innerWidth; H = window.innerHeight;
            canvas.width = W * dpr; canvas.height = H * dpr;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        resize();
        window.addEventListener('resize', resize);

        // vločky jsou světle modré s bílým středem, aby byly vidět i na bílé administraci
        var flakes = [];
        function spawn(y) {
            var r = 2 + Math.random() * 3.6;
            flakes.push({
                x: Math.random() * W, y: y,
                r: r,
                vy: 0.5 + r * 0.22 + Math.random() * 0.4,        // větší padají rychleji
                sway: Math.random() * Math.PI * 2,
                swaySpeed: 0.01 + Math.random() * 0.02,
                swayAmp: 0.3 + Math.random() * 0.8,
                star: r > 3.6,                                      // ty největší jsou hvězdičky
                rot: Math.random() * Math.PI
            });
        }
        var COUNT = Math.round(Math.min(220, W * H / 5500));
        for (var i = 0; i < COUNT; i++) spawn(-Math.random() * H);   // začínají nad obrazovkou

        function drawStar(f) {
            ctx.save();
            ctx.translate(f.x, f.y);
            ctx.rotate(f.rot);
            ctx.strokeStyle = 'rgba(120,170,235,0.95)';
            ctx.lineWidth = 1.3;
            ctx.lineCap = 'round';
            for (var k = 0; k < 6; k++) {
                ctx.rotate(Math.PI / 3);
                ctx.beginPath();
                ctx.moveTo(0, 0); ctx.lineTo(0, f.r * 1.9);
                ctx.moveTo(0, f.r * 1.1); ctx.lineTo(f.r * 0.5, f.r * 1.5);
                ctx.moveTo(0, f.r * 1.1); ctx.lineTo(-f.r * 0.5, f.r * 1.5);
                ctx.stroke();
            }
            ctx.restore();
        }

        var start = performance.now();
        (function frame(now) {
            var t = now - start;
            var alpha = t < SNIH_DELKA_MS - 2000 ? 1 : Math.max(0, (SNIH_DELKA_MS - t) / 2000);
            ctx.clearRect(0, 0, W, H);
            ctx.globalAlpha = alpha;
            flakes.forEach(function (f) {
                f.sway += f.swaySpeed;
                f.y += f.vy;
                f.x += Math.sin(f.sway) * f.swayAmp;
                f.rot += 0.005;
                if (f.y - f.r * 2 > H && t < SNIH_DELKA_MS - 3000) {   // nová vločka nahoře, dokud nekončíme
                    f.y = -10; f.x = Math.random() * W;
                }
                if (f.star) {
                    drawStar(f);
                } else {
                    ctx.beginPath();
                    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
                    ctx.fillStyle = 'rgba(150,190,240,0.85)';
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(f.x - f.r * 0.25, f.y - f.r * 0.25, f.r * 0.45, 0, Math.PI * 2);
                    ctx.fillStyle = 'rgba(255,255,255,0.9)';
                    ctx.fill();
                }
            });
            if (t < SNIH_DELKA_MS && getSet('snih') && getSet('zapnuto')) {
                requestAnimationFrame(frame);
            } else {
                window.removeEventListener('resize', resize);
                canvas.remove();
            }
        })(start);
    }

    // ------------------------------------------------------------------
    // Efekt: z tlačítka se rozletí konfety
    // ------------------------------------------------------------------
    var EFEKT_KONFETY = true;   // false = bez konfet

    // smer: 'roh' = tlačítko vpravo dole (letí doleva nahoru), 'shora' = ikonka v liště (rozprsk dolů)
    function confetti(el, smer) {
        if (!getSet('zapnuto') || !getSet('konfety')) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

        var r = el.getBoundingClientRect();
        var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        var dpr = window.devicePixelRatio || 1;
        var canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:100000;';
        canvas.width = window.innerWidth * dpr;
        canvas.height = window.innerHeight * dpr;
        document.body.appendChild(canvas);
        var ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        var colors = ['#1a5aa6', '#f5c400', '#e63946', '#2a9d8f', '#ff7f11', '#8338ec', '#ffffff'];
        var parts = [];
        for (var i = 0; i < 450; i++) {
            var angle, speed;
            if (smer === 'shora') {
                // ikonka nahoře v liště: konfety se rozprsknou do stran a dolů
                angle = Math.PI * (-0.15 + Math.random() * 1.3);
                speed = 4 + Math.random() * 18;
            } else {
                // tlačítko je v pravém dolním rohu, konfety letí hlavně doleva a nahoru
                angle = Math.PI * (0.8 + Math.random() * 0.95);
                speed = 5 + Math.random() * 26;
            }
            parts.push({
                x: cx, y: cy,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - (smer === 'shora' ? 2 : 6),
                w: 5 + Math.random() * 6,
                h: 3 + Math.random() * 5,
                rot: Math.random() * Math.PI,
                vr: (Math.random() - 0.5) * 0.4,
                color: colors[i % colors.length],
                round: Math.random() < 0.3
            });
        }
        var start = performance.now();
        (function frame(now) {
            var t = now - start;
            ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
            var alpha = t < 2400 ? 1 : Math.max(0, 1 - (t - 2400) / 800);
            parts.forEach(function (p) {
                p.vy += 0.28;        // gravitace
                p.vx *= 0.98;        // odpor vzduchu
                p.vy *= 0.98;
                p.x += p.vx;
                p.y += p.vy;
                p.rot += p.vr;
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.fillStyle = p.color;
                ctx.strokeStyle = 'rgba(0,0,0,0.15)';
                if (p.round) {
                    ctx.beginPath();
                    ctx.arc(0, 0, p.h / 1.5, 0, Math.PI * 2);
                    ctx.fill();
                } else {
                    // „mávání“ konfety
                    var sy = Math.abs(Math.cos(p.rot * 2));
                    ctx.fillRect(-p.w / 2, -p.h * sy / 2, p.w, p.h * sy + 0.5);
                }
                ctx.restore();
            });
            if (t < 3200) requestAnimationFrame(frame);
            else canvas.remove();
        })(start);
    }

    // Hláška „Nejdřív zaškrtněte objednávky“ je vždy jen v jednom tlačítku najednou.
    // Kliknutí na druhé tlačítko ji tam „přestěhuje“: první se vrátí na svůj nápis
    // a druhé se zároveň roztáhne (jeden společný pohyb místo několika za sebou).
    var noSel = { btn: null, restore: null, timer: null };

    function showNoSelection(button, restoreFn) {
        tears(button);
        playSound('bwomp');
        if (noSel.btn !== button || !button.isConnected) {
            if (noSel.btn && noSel.restore) noSel.restore();   // hláška z prvního tlačítka zmizí
            noSel.btn = button;
            noSel.restore = restoreFn;
            morphLabel(button, '<span>Nejdřív zaškrtněte objednávky</span>');
        }
        clearTimeout(noSel.timer);
        noSel.timer = setTimeout(clearNoSelection, 2500);
    }

    function clearNoSelection() {
        clearTimeout(noSel.timer);
        var r = noSel.restore;
        noSel.btn = null; noSel.restore = null; noSel.timer = null;
        if (r) r();
    }

    function onClick() {
        if (!printerName() && !askName()) return;
        var jobs = isDetailPage() ? jobsFromDetail() : jobsFromList();
        if (!jobs.length) {
            showNoSelection(btn, function () { setBtn(LABEL, false); });
            return;
        }
        if (noSel.btn) clearNoSelection();   // hlášku v druhém tlačítku hned vrátit
        confetti(btn);
        playSound('pop');
        setProgress(0, jobs.length);
        loadAll(jobs, function (d, n) { setProgress(d, n); })
            .then(function (orders) {
                var bad = orders.filter(function (o) { return o.error || !o.items.length; });
                if (bad.length) {
                    var list = bad.map(function (o) {
                        return '• ' + (o.number || 'ID ' + o.id) + (o.error ? ' (nepodařilo se načíst)' : ' (žádné položky)');
                    }).join('\n');
                    if (!window.confirm('U ' + bad.length + ' z ' + orders.length + ' objednávek je problém:\n\n' +
                            list + '\n\nNa listu bude upozornění. Přesto tisknout?')) {
                        setBtn(LABEL, false);
                        return;
                    }
                }
                printOrders(orders);
                setBtn(LABEL, false);
            });
    }

    var BTN_TRANSITION_BEZ_SIRKY = 'transform .09s ease-out, box-shadow .09s ease-out, background-color .08s ease-out, filter .12s ease, opacity .2s ease';
    var BTN_TRANSITION = BTN_TRANSITION_BEZ_SIRKY + ', width .3s ease';

    // tlačítko s efektem zvětšení při najetí myší a promáčknutí při stisku
    // 3D tlačítko: tmavší spodní hrana, při stisku tlačítko „zajede“ dolů
    var HRANA_PX = 5;

    function makeButton(colors, onClickFn) {
        var edge = colors.edge || '#0e3a6e';
        var SHADOW_REST = '0 ' + HRANA_PX + 'px 0 ' + edge + ', 0 ' + (HRANA_PX + 2) + 'px 12px rgba(0,0,0,.25)';
        var SHADOW_HOVER = '0 ' + HRANA_PX + 'px 0 ' + edge + ', 0 ' + (HRANA_PX + 4) + 'px 16px rgba(0,0,0,.3)';
        var SHADOW_DOWN = '0 0 0 ' + edge + ', 0 2px 4px rgba(0,0,0,.25)';
        var b = document.createElement('button');
        b.type = 'button';
        b.style.cssText = 'display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:8px;cursor:pointer;' +
            'font:bold 14px Arial,sans-serif;box-shadow:' + SHADOW_REST + ';' +
            'background:' + colors.bg + ';color:' + colors.fg + ';border:' + (colors.border || '0') + ';' +
            'white-space:nowrap;overflow:hidden;justify-content:center;transition:' + BTN_TRANSITION + ';';
        b.addEventListener('click', onClickFn);
        var hovered = false;
        function rest() {
            var up = hovered && !b.disabled;
            b.style.transform = up ? 'scale(1.06)' : '';
            b.style.boxShadow = up ? SHADOW_HOVER : SHADOW_REST;
            b.style.backgroundColor = colors.bg;
            b.style.filter = up ? 'brightness(1.08)' : '';
        }
        function press() {
            if (b.disabled) return;
            b.style.transform = 'translateY(' + HRANA_PX + 'px)';
            b.style.boxShadow = SHADOW_DOWN;
            b.style.backgroundColor = colors.bgPressed;
            b.style.filter = '';
        }
        b.addEventListener('pointerenter', function () { hovered = true; rest(); });
        b.addEventListener('pointerleave', function () { hovered = false; rest(); });
        b.addEventListener('pointerdown', press);
        b.addEventListener('pointerup', rest);
        b.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') press(); });
        b.addEventListener('keyup', rest);
        b._rest = rest;   // po změně stavu (načítání) přepočítat vzhled
        return b;
    }

    function addButton() {
        if (!getSet('zapnuto')) return;
        if (document.getElementById('kdl-box')) { addLabelsButton(); return; }
        if (!isDetailPage() && !isListPage()) return;

        var box = document.createElement('div');
        box.id = 'kdl-box';
        // pozici dopočítá positionBox() podle chatu Shoptetu (modrá bublina vpravo dole)
        box.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:99999;display:flex;align-items:center;gap:10px;font:12px Arial,sans-serif;';

        btn = makeButton({ bg: '#1a5aa6', bgPressed: '#154a8a', fg: '#fff' }, onClick);
        box.appendChild(btn);
        document.body.appendChild(box);
        setBtn(LABEL, false);
        addLabelsButton();
        positionBox();
    }

    // Tlačítka se postaví vlevo vedle chatu Shoptetu a svisle na střed s jeho bublinou.
    // Když chat na stránce není, zůstanou v pravém dolním rohu.
    function findChatBubble(box) {
        // 1) chatbot Shoptetu (Feedbot): viditelná modrá bublina je přímo jeho hlavička
        //    (obal kolem ní může být větší, a pak by střed nesedel)
        var fb = document.querySelector('.feedbot-header');
        if (fb) {
            var fr = fb.getBoundingClientRect();
            if (fr.width > 0 && fr.height > 0) {
                if (fr.width < 220 && fr.height < 220) return fr;
                return 'keep';   // chat je otevřený: tlačítka nechat, kde jsou
            }
        }
        // 2) záloha: cokoli pevně umístěného v pravém dolním rohu
        var x = window.innerWidth - 45, y = window.innerHeight - 45;
        var prev = box.style.pointerEvents;
        box.style.pointerEvents = 'none';            // aby sonda nenarazila na naše tlačítka
        var el = document.elementFromPoint(x, y);
        box.style.pointerEvents = prev;
        for (var i = 0; el && i < 6; i++, el = el.parentElement) {
            if (el === document.body || el === document.documentElement) return null;
            if (getComputedStyle(el).position === 'fixed') {
                var r = el.getBoundingClientRect();
                if (r.width > 20 && r.width < 220 && r.height > 20 && r.height < 220) return r;
                return 'keep';   // otevřené okno chatu apod.: tlačítka nechat, kde jsou
            }
        }
        return null;
    }

    function positionBox() {
        var box = document.getElementById('kdl-box');
        if (!box) return;
        var r = findChatBubble(box);
        if (r === 'keep') return;
        var right = 20, bottom = 20;
        if (r) {
            right = Math.round(window.innerWidth - r.left + 14);
            // + polovina 3D hrany: střed celého viditelného tlačítka i s hranou na střed bubliny
            bottom = Math.round(window.innerHeight - (r.top + r.height / 2) - box.offsetHeight / 2 + HRANA_PX / 2);
        }
        if (box.style.right !== right + 'px') box.style.right = right + 'px';
        if (box.style.bottom !== bottom + 'px') box.style.bottom = bottom + 'px';
    }
    window.addEventListener('resize', function () { positionBox(); });

    // ------------------------------------------------------------------
    // Tlačítko „Štítky“: klikne za vás na Zásilky → Tisknout štítky (Balíky)
    // ------------------------------------------------------------------
    var STITKY_SEL = '[data-custom-action="openCreateAndPrintShipmentsModal"]';
    var STITKY_LABEL = '<span aria-hidden="true">🏷️</span><span>Štítky</span>';

    function addLabelsButton() {
        var box = document.getElementById('kdl-box');
        if (!box || document.getElementById('kdl-labels')) return;
        if (!document.querySelector(STITKY_SEL)) return;   // jen tam, kde Shoptet tisk štítků nabízí

        var lb = makeButton({ bg: '#1a5aa6', bgPressed: '#154a8a', fg: '#fff' }, function () {
            var link = document.querySelector(STITKY_SEL);
            var info = function (t) {
                morphLabel(lb, '<span>' + esc(t) + '</span>');
                clearTimeout(lb._msgT);
                lb._msgT = setTimeout(function () { morphLabel(lb, STITKY_LABEL); }, 2500);
            };
            if (!link) { info('Štítky tu nejsou k dispozici'); return; }
            if (isListPage() && !jobsFromList().length) {
                showNoSelection(lb, function () { morphLabel(lb, STITKY_LABEL); });
                return;
            }
            clearTimeout(lb._msgT);
            if (noSel.btn) clearNoSelection();
            morphLabel(lb, STITKY_LABEL);
            confetti(lb);
            playSound('tada');
            link.click();
        });
        lb.id = 'kdl-labels';
        lb.title = 'Zásilky → Tisknout štítky (Balíky)';
        lb.innerHTML = STITKY_LABEL;
        box.insertBefore(lb, box.firstChild);
    }

    // ------------------------------------------------------------------
    // Zvýraznění množství víc než 1 ks v administraci
    // (detail objednávky a náhled objednávky při najetí myší v přehledu)
    // ------------------------------------------------------------------
    var ZVYRAZNIT_MNOZSTVI = true;   // false = nezvýrazňovat
    var QTY_TITLE_RE = /^Červené číslo uvádí počet kusů/;
    var QTY_HEADER_RE = /^(mn\.?|množství)$/i;

    function ensureQtyStyle() {
        if (document.getElementById('kdl-qty-style')) return;
        var st = document.createElement('style');
        st.id = 'kdl-qty-style';
        // barvu čísla nechává na Shoptetu (červená = není skladem)
        st.textContent = 'td.kdl-qty-multi { background: #fff3a0 !important; font-weight: bold !important; font-size: 1.35em !important; }';
        document.head.appendChild(st);
    }

    function qtyColumnIndex(table) {
        var head = table.tHead && table.tHead.rows[table.tHead.rows.length - 1];
        if (!head) return -1;
        var idx = 0;
        for (var i = 0; i < head.cells.length; i++) {
            var c = head.cells[i];
            if (QTY_HEADER_RE.test(txt(c))) return idx;
            idx += c.colSpan || 1;
        }
        return -1;
    }

    function cellAt(tr, col) {
        var idx = 0;
        for (var i = 0; i < tr.cells.length; i++) {
            if (idx === col) return tr.cells[i];
            idx += tr.cells[i].colSpan || 1;
            if (idx > col) return null;
        }
        return null;
    }

    function markCell(td) {
        if (!td || td.dataset.kdlQty) return;
        td.dataset.kdlQty = '1';
        var q = parseQty(txt(td));
        if (q.num !== null && q.num > 1) td.classList.add('kdl-qty-multi');
    }

    function unhighlightQuantities() {
        document.querySelectorAll('td.kdl-qty-multi').forEach(function (td) { td.classList.remove('kdl-qty-multi'); });
        document.querySelectorAll('td[data-kdl-qty]').forEach(function (td) { delete td.dataset.kdlQty; });
    }

    function highlightQuantities() {
        if (!getSet('zapnuto') || !getSet('zvyrazneni')) return;
        var onDetail = /\/admin\/objednavky-detail\//.test(location.pathname);
        var found = false;

        // náhled objednávky (a případně detail): buňky s nápovědou Shoptetu k množství
        document.querySelectorAll('td[title]').forEach(function (td) {
            if (QTY_TITLE_RE.test(td.getAttribute('title'))) { found = true; ensureQtyStyle(); markCell(td); }
        });

        // detail objednávky: sloupec „Mn.“ v tabulce položek
        if (onDetail) {
            document.querySelectorAll('table').forEach(function (table) {
                var col = qtyColumnIndex(table);
                if (col < 0) return;
                ensureQtyStyle();
                Array.prototype.forEach.call(table.tBodies, function (tb) {
                    Array.prototype.forEach.call(tb.rows, function (tr) { markCell(cellAt(tr, col)); });
                });
            });
        }
        return found;
    }

    // ------------------------------------------------------------------
    // Ikonka v horní liště administrace: je vidět, že skript běží
    // ------------------------------------------------------------------
    var IKONA_V_LISTE = true;          // false = bez ikonky
    // 'linka' = tenká obrysová tiskárna ve stylu ostatních ikon Shoptetu (tvar podle Tabler Icons, MIT),
    // 'tiskarna' = plná bílá tiskárna, 'ctverec' / 'kruh' = s modrým podkladem
    var TVAR_IKONY = 'ctverec';
    var IKONY = {
        linka: 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%221.6%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M17%2017h2a2%202%200%200%200%202%20-2v-4a2%202%200%200%200%20-2%20-2h-14a2%202%200%200%200%20-2%202v4a2%202%200%200%200%202%202h2%22/%3E%3Cpath%20d%3D%22M17%209v-4a2%202%200%200%200%20-2%20-2h-6a2%202%200%200%200%20-2%202v4%22/%3E%3Cpath%20d%3D%22M7%2015a2%202%200%200%201%202%20-2h6a2%202%200%200%201%202%202v4a2%202%200%200%201%20-2%202h-6a2%202%200%200%201%20-2%20-2z%22/%3E%3C/svg%3E',
        tiskarna: 'data:image/png;base64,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',
        ctverec: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAFJklEQVR42u2bW2wUZRTHf983u223XQpUS2+UXaDSGpFqaREkMWAQRBIKCJiIVEq0GryFwIO8CD5INWpqIpBACFCJwQQo1jYQ4wNqhFDkYohAG2gp20Irt9JStred+XygLFvksoWt7O70/zSbmflmzv+c853LzhH0AsMXl2TqHl6WQk00EBkC4oFBPDoo4CoKl5L8JZX4WUZ27a7ZML/Z3wXE/S4YW7Deerkj/g1gqYKnCXqo68B3FqkVVm+eVfdQBAzL2zlFCLEWGEXooU3B566zg1fz62RP7wiYtNficDQVAsv8sZIgxwGLQW711jkX/CLAuWhzlMHAH4Qil7CBOq00prk2vVpz+xl5u+bDT3gAkSZ0sc+5aEfGPQlwOJoKw094LxKVkrvSF5cOuCMBw/J2Tun2+XBGRruuF4MSPQgYW7De2r3bC8Ifs515u/J6EHCpM35hiIa6B9sSBZ8lF5RF33IBxUeYCykRnV0fAsjhi0sygTEmIwBDsQSUkMpgOiaEgFRHfukEiVLPY1IoQ82TCpFuVgKEMCZIIBHTmoBIk0AM5sUgCWgmJkCTmByWvn7A1KwkZo5PRfQyyVYKSg/U8cuRhtAmoKggm5ioB3vM5DEJPPVuWZ++X5+7wIMKDxAdaQl9F7iJ8oPneH/dQb+uXfveOGbkpPwv72X6TbCfgP4w2AcYkWgnfWgs0if2JcXZ/PbrpDib93hGTgqGUlTWt3CmsTXw9YDjzRIVqMXsNgtFb2fzUlZSn2hrz6HzLN94mOvtnuB0gb4UHmB6djJfvTU2OF1gRKLdK/yZxla+/amKji4de7SVYfHRVNa1YBj+GZuUgozUWFwX3bS6u4iK0PhgZgbOhBimZyfjTLBT+09rcBEwKiXWe7ymrIqS/a6HWq+s4r8tnK+7tZ8+NDZgBMjAlVW3Nrz2Tj3g5t/ecWtNixT9YbC/GuyvBvurweCyALfPJjVsSEzAq0Fnot173BrARChgBBypvkxbp44tQmPZnCfJGfUYbT7RICbS/9ZjTLfmhbhBhi1C44XRCV6ij1ZfCT4Cmq938eWO43zy+hgsmuTFzJ7d9idSYpmalcQ37+QQfRcy3B06SzccIi15QI9awBdfbP+bFndXwAjQBj3z2qpALXa0uonTDa04E+wMtkcifeL1qfPXGBht5dmRcXe932qRuDt0oqxaj4LIoytO1jXz6ffH2P6HK7ijQHlFPeUV9d7ftVtmA9BwpY215VVYNIntLhbQ1qGzpqySj+eP9obC4fm7wqMlBlB30c3yjYfNlQjdRHIv+gHJPuYfNgRkpcWRlTbOfC2xmofo4tQ0Xgt9C5i3+neeS3+8119fKaCi6lLoE3C5pYPdf54jmLvCOuaFLoFmExPQKgVUm5iABolgv3nlV5XSMNhhXgLEPukacWw/UG9K/WPskaxaZQjEOhNq/6ireO7xG5mguFoEwmWuL+SMIm8qXLslv10IVppI/hOu2rhtPWqB2i2zilGUmEB4QxgsuTlJ5lMMCRVl0RYBJ8OcgMLarXN+u2M1WLUp95rUtNlAY5h6/s6zbs/Ke5bDZzblVilNTVRwKtyEt8baFrB9vu7X5OjIhSVDPJJSYHyo+zxQeNbtWXm78PefHZ601+JwXlmBEisAWwgKf0IYLPH1+V4PTwOMzP8x1WPoK0AsBOyhkOQoYRS5auO23WtumN6OyaUt2B3rsba/Yig1TSAzQTm4MT7/KP9mb0JxAaFOgtinMPa4iuce9/fmfwGxOrgbA4DKGQAAAABJRU5ErkJggg==',
        kruh: 'data:image/png;base64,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'
    };

    function scriptVersion() {
        try { return GM_info.script.version; } catch (e) { return ''; }
    }

    function addBadge() {
        if (!IKONA_V_LISTE || document.getElementById('kdl-badge')) return;

        // přesné místo: hned vlevo od čepičky (Shoptet Univerzita)
        var uni = document.querySelector('li.headerNavigation__item--university');
        if (uni && uni.parentNode) {
            insertBadge(uni.parentNode, uni, 'li');
            return;
        }

        // záloha, kdyby Shoptet lištu změnil: první položka lišty
        var userLink = document.querySelector('.headerNavigation__link--user');
        if (!userLink) return;

        // najít položku lišty (např. <li>), ve které je uživatelské menu,
        // tj. předka, jehož rodič obsahuje i další ikonky lišty (čepička, otazník…)
        var item = userLink;
        while (item.parentNode && item.parentNode !== document.body &&
               item.parentNode.querySelectorAll('.headerNavigation__link').length < 2) {
            item = item.parentNode;
        }
        var list = item.parentNode;
        if (!list || list === document.body) return;

        // první položka lišty s odkazem = čepička; ikonku dáme vlevo vedle ní
        var first = null;
        for (var i = 0; i < list.children.length; i++) {
            if (list.children[i].querySelector('.headerNavigation__link')) { first = list.children[i]; break; }
        }
        if (!first) first = item;

        insertBadge(list, first, first.tagName === 'LI' ? 'li' : 'div');
    }

    function insertBadge(list, before, tag) {
        var wrap = document.createElement(tag);
        wrap.id = 'kdl-badge';
        wrap.className = 'headerNavigation__item';
        wrap.style.cssText = 'display:flex;align-items:center;justify-content:center;';

        var img = document.createElement('img');
        img.src = IKONY[TVAR_IKONY] || IKONY.ctverec;
        img.alt = '';
        img.title = NAZEV + ' – klikněte pro informace a nastavení';
        img.style.cssText = (TVAR_IKONY === 'linka' ? 'width:24px;height:24px;' : TVAR_IKONY === 'tiskarna' ? 'height:26px;width:auto;' : 'width:32px;height:32px;') + 'display:block;cursor:pointer;margin:0 4px;' +
            'transition:transform .15s ease-out;';
        if (!getSet('zapnuto')) img.style.filter = 'grayscale(1) opacity(.55)';
        // mírné zvětšení při najetí myší
        img.addEventListener('mouseenter', function () { img.style.transform = 'scale(1.15)'; });
        img.addEventListener('mouseleave', function () { img.style.transform = ''; });
        wrap.appendChild(img);

        // kliknutí otevře / zavře info okénko
        img.addEventListener('click', function (e) {
            e.stopPropagation();
            if (infoOpen()) hideInfo(); else { showInfo(img); confetti(img, 'shora'); playSound('klik'); }
        });
        list.insertBefore(wrap, before);
        showPrintSummary();   // po obnovení stránky dobíhá zbytek času
    }

    // ------------------------------------------------------------------
    // Statistika tisku (jen v tomto prohlížeči) a info okénko u ikonky
    // ------------------------------------------------------------------
    var LS_STATS = 'korinekDL.stats';

    function todayKey() {
        var d = new Date();
        return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    }
    function loadStats() {
        try { return JSON.parse(lsGet(LS_STATS)) || {}; } catch (e) { return {}; }
    }
    // „1 149 Kč“ / „1 149,50 Kč“ → 1149 / 1149.5
    function parseKc(t) {
        var n = parseFloat(String(t || '').replace(/[^\d,.-]/g, '').replace(',', '.'));
        return isNaN(n) ? 0 : n;
    }
    function formatKc(n) {
        return Math.round(n).toLocaleString('cs-CZ') + ' Kč';
    }

    function recordPrint(orders) {
        var ok = orders.filter(function (o) { return !o.error; });
        var count = ok.length;
        var sum = ok.reduce(function (a, o) { return a + parseKc(o.total); }, 0);
        var st = loadStats();
        if (st.day !== todayKey()) { st.day = todayKey(); st.todayOrders = 0; st.todayPrints = 0; }
        st.todayOrders = (st.todayOrders || 0) + count;
        st.todayPrints = (st.todayPrints || 0) + 1;
        st.lastAt = Date.now();
        st.lastCount = count;
        st.lastSum = sum;
        lsSet(LS_STATS, JSON.stringify(st));
        showPrintSummary();
    }

    // Po tisku se vedle ikonky v liště na 15 s ukáže, kolik objednávek a za kolik se vytisklo
    var SOUHRN_TISKU_MS = 15000;   // jak dlouho je souhrn vidět (ms)
    var summaryTimer = null;

    function showPrintSummary() {
        var wrap = document.getElementById('kdl-badge');
        var st = loadStats();
        if (!wrap || !st.lastAt) return;
        var left = SOUHRN_TISKU_MS - (Date.now() - st.lastAt);
        var el = document.getElementById('kdl-badge-sum');
        if (left <= 0) { if (el) el.remove(); return; }

        // text se „vysune“ plynulým rozšířením šířky, takže ikonka plynule uhne
        // a po skrytí se stejně plynule vrátí na původní místo
        var ANIM = 'width .45s ease, margin-left .45s ease, opacity .35s ease';
        if (!el) {
            el = document.createElement('div');
            el.id = 'kdl-badge-sum';
            el.style.cssText = 'display:flex;flex-direction:column;justify-content:center;line-height:1.25;' +
                'color:#fff;font:12px Arial,sans-serif;white-space:nowrap;overflow:hidden;' +
                'width:0;margin-left:0;opacity:0;transition:' + ANIM + ';';
            wrap.appendChild(el);
        }
        el.innerHTML = '<b style="font-size:13px;">' + st.lastCount + ' ' + ordersWord(st.lastCount) + '</b>' +
            '<span style="color:#aab3bf;">' + (st.lastSum != null ? formatKc(st.lastSum) : '') + '</span>';
        el.title = 'Právě vytištěno';
        el.dataset.closing = '';

        // cílová šířka = šířka obsahu
        var prev = el.style.width;
        el.style.transition = 'none';
        el.style.width = 'auto';
        var target = el.scrollWidth;
        el.style.width = prev;
        void el.offsetWidth;   // potvrdit výchozí stav před animací
        el.style.transition = ANIM;
        requestAnimationFrame(function () {
            el.style.width = target + 'px';
            el.style.marginLeft = '8px';
            el.style.opacity = '1';
        });

        clearTimeout(summaryTimer);
        summaryTimer = setTimeout(function () {
            el.dataset.closing = '1';
            el.style.opacity = '0';
            el.style.width = '0';
            el.style.marginLeft = '0';
            setTimeout(function () { if (el.dataset.closing === '1') el.remove(); }, 500);
        }, left);
    }

    function agoText(ts) {
        var min = Math.round((Date.now() - ts) / 60000);
        if (min < 1) return 'právě teď';
        if (min < 60) return 'před ' + min + ' min';
        var d = new Date(ts);
        var time = d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
        if (new Date().toDateString() === d.toDateString()) return 'dnes v ' + time;
        return d.toLocaleDateString('cs-CZ') + ' ' + time;
    }
    function ordersWord(n) {
        return n === 1 ? 'objednávka' : (n >= 2 && n <= 4 ? 'objednávky' : 'objednávek');
    }

    function toggleHtml(key, on) {
        var names = { zapnuto: 'Zapnout nebo vypnout skript', zvyrazneni: 'Zvýraznění 2+ ks', konfety: 'Konfety', zvuk: 'Zvuk', snih: 'Sníh', svetylka: 'Vánoční světýlka' };
        return '<button type="button" data-kdl-toggle="' + key + '" aria-pressed="' + on + '" ' +
            'aria-label="' + esc(names[key] || key) + '" title="' + (on ? 'Vypnout' : 'Zapnout') + '" ' +
            'style="position:relative;width:34px;height:20px;border:0;border-radius:10px;cursor:pointer;padding:0;flex:0 0 auto;' +
            'background:' + (on ? '#3ddc84' : '#4a525e') + ';transition:background .15s;">' +
            '<span style="position:absolute;top:2px;left:' + (on ? '16px' : '2px') + ';width:16px;height:16px;border-radius:50%;' +
            'background:#fff;transition:left .15s;box-shadow:0 1px 2px rgba(0,0,0,.3);"></span></button>';
    }

    function infoHtml() {
        var v = scriptVersion();
        var on = getSet('zapnuto');
        var st = loadStats();
        var today = st.day === todayKey() ? (st.todayOrders || 0) : 0;
        var rows = [];

        var head = '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">' +
                '<div style="flex:1;">' +
                    '<b style="font-size:14px;">' + esc(NAZEV) + '</b>' +
                    '<div style="display:flex;align-items:center;gap:6px;margin-top:3px;color:' + (on ? '#3ddc84' : '#ff8a80') + ';">' +
                        '<span style="width:8px;height:8px;border-radius:50%;background:currentColor;"></span>' +
                        (on ? 'Aktivní' : 'Vypnuto') +
                        (v ? '<span style="color:#9aa4b2;">· verze ' + esc(v) + '</span>' : '') +
                    '</div>' +
                '</div>' +
                toggleHtml('zapnuto', on) +
            '</div>';

        if (!on) {
            return head + '<div style="color:#c3cad4;">Skript je vypnutý: tlačítko pro tisk dodacích listů ani zvýraznění množství se nezobrazují. ' +
                'Zapnete ho přepínačem vpravo nahoře.</div>';
        }

        // co se dá dělat na této stránce
        if (isDetailPage()) {
            rows.push(['Tato stránka', 'detail objednávky — tlačítko vpravo dole vytiskne její dodací list']);
        } else if (isListPage()) {
            var n = jobsFromList().length;
            rows.push(['Vybráno', n ? '<b>' + n + '</b> ' + ordersWord(n) + ' k tisku' : 'nic — zaškrtněte objednávky a tiskněte tlačítkem vpravo dole']);
        } else {
            rows.push(['Tato stránka', 'tisk je dostupný v přehledu objednávek a v detailu objednávky']);
        }
        rows.push(['Dnes vytištěno', '<b>' + today + '</b> ' + ordersWord(today) + ' (na tomto počítači)']);
        if (st.lastAt) rows.push(['Naposledy', agoText(st.lastAt) + ' · ' + st.lastCount + ' ' + ordersWord(st.lastCount) +
            (st.lastSum != null ? ' · ' + formatKc(st.lastSum) : '')]);
        rows.push(['Vystavil(a)', esc(printerName() || '—')]);

        var feat = function (key, label) {
            return '<div style="display:flex;align-items:center;justify-content:space-between;padding:4px 0;">' +
                '<span>' + label + '</span>' + toggleHtml(key, getSet(key)) + '</div>';
        };

        return head +
            '<table style="border-collapse:collapse;width:100%;">' +
            rows.map(function (r) {
                return '<tr><td style="color:#9aa4b2;padding:3px 10px 3px 0;white-space:nowrap;vertical-align:top;">' + r[0] + '</td>' +
                    '<td style="padding:3px 0;">' + r[1] + '</td></tr>';
            }).join('') +
            '</table>' +
            '<div style="margin-top:8px;padding-top:6px;border-top:1px solid #333a44;">' +
                feat('zvyrazneni', 'Zvýraznění 2+ ks v administraci') +
                feat('konfety', 'Konfety') +
                feat('zvuk', 'Zvuk') +
                feat('snih', 'Sníh v detailu objednávky') +
                feat('svetylka', 'Vánoční světýlka') +
            '</div>' +
            '<div style="margin-top:6px;padding-top:8px;border-top:1px solid #333a44;color:#9aa4b2;">' +
                'Tip: v dialogu tisku nechte Měřítko a Okraje na „Výchozí“.' +
            '</div>';
    }

    // použije nastavení hned, bez obnovení stránky
    function applySettings() {
        var on = getSet('zapnuto');
        var box = document.getElementById('kdl-box');
        if (!on && box) box.remove();
        if (on) addButton();
        unhighlightQuantities();
        highlightQuantities();
        updateLights();
        var badgeImg = document.querySelector('#kdl-badge img');
        if (badgeImg) badgeImg.style.filter = on ? '' : 'grayscale(1) opacity(.55)';
    }

    function infoOpen() {
        var box = document.getElementById('kdl-info');
        return !!(box && box.dataset.open === '1');
    }

    function showInfo(anchor) {
        var box = document.getElementById('kdl-info');
        if (!box) {
            box = document.createElement('div');
            box.id = 'kdl-info';
            box.style.cssText = 'position:fixed;z-index:100001;width:300px;background:#1d2229;color:#e8ecf1;' +
                'border-radius:8px;padding:12px 14px;font:12px/1.4 Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);' +
                'opacity:0;transform:translateY(-4px);transition:opacity .12s, transform .12s;visibility:hidden;';
            document.body.appendChild(box);
            box.addEventListener('click', function (e) {
                e.stopPropagation();   // klik uvnitř okénka ho nezavírá
                var t = e.target.closest('[data-kdl-toggle]');
                if (!t) return;
                var key = t.getAttribute('data-kdl-toggle');
                setSet(key, !getSet(key));
                applySettings();
                box.innerHTML = infoHtml();
                if (key !== 'zapnuto' || getSet('zapnuto')) {
                    if (key === 'zvuk' && getSet('zvuk')) playSound('klik');   // ukázka zvuku po zapnutí
                    if (key === 'snih' && getSet('snih') && !document.getElementById('kdl-snow')) snow();   // ukázka sněhu
                    if (getSet('zapnuto') && getSet('konfety') && (key === 'zapnuto' || key === 'konfety')) {
                        confetti(document.querySelector('#kdl-badge img') || t, 'shora');
                    }
                }
            });
        }
        box.innerHTML = infoHtml();
        var r = anchor.getBoundingClientRect();
        var left = Math.min(Math.max(8, r.left + r.width / 2 - 150), window.innerWidth - 308);
        box.style.left = left + 'px';
        box.style.top = (r.bottom + 10) + 'px';
        box.dataset.open = '1';
        box.style.visibility = 'visible';
        requestAnimationFrame(function () { box.style.opacity = '1'; box.style.transform = 'translateY(0)'; });
    }

    function hideInfo() {
        var box = document.getElementById('kdl-info');
        if (!box) return;
        box.dataset.open = '';
        box.style.opacity = '0';
        box.style.transform = 'translateY(-4px)';
        setTimeout(function () { if (box.dataset.open !== '1') box.style.visibility = 'hidden'; }, 150);
    }

    // zavření info okénka kliknutím mimo něj nebo klávesou Esc (registruje se jen jednou)
    document.addEventListener('click', function (e) {
        var box = document.getElementById('kdl-info');
        if (infoOpen() && box && !box.contains(e.target)) hideInfo();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && infoOpen()) hideInfo(); });

    addButton();
    highlightQuantities();
    addBadge();
    snow();
    updateLights();
    var pending = false;
    new MutationObserver(function () {
        if (pending) return;
        pending = true;
        setTimeout(function () { pending = false; addButton(); positionBox(); highlightQuantities(); addBadge(); updateLights(); }, 300);
    }).observe(document.body, { childList: true, subtree: true });

    // pro ladění v konzoli
    window.KorinekDL = {
        parseOrder: parseOrder, loadOrder: loadOrder, buildHtml: buildHtml, paginate: paginate, findCreatedDate: findCreatedDate, storeFromShipping: storeFromShipping, carrierFromShipping: carrierFromShipping
    };
})();
