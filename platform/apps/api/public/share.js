(function () {
  'use strict';
  var root = document.getElementById('creative');
  var token = location.pathname.split('/').pop();
  function el(tag, text, kids) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    (kids || []).forEach(function (k) { e.appendChild(k); });
    return e;
  }
  function num(n) { return Number(n).toLocaleString('vi-VN'); }
  function day(s) { return s.slice(0, 10).split('-').reverse().join('/'); }
  function rate(d) { return d.views ? (d.clicks / d.views * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%' : ''; }

  function report(d) {
    document.body.className = 'page';
    root.className = 'document';
    root.append(el('h1', d.name), Object.assign(el('p', d.tenant_name + ', từ ' + day(d.starts_on) + ' đến ' + day(d.ends_on)), { className: 'soft' }));
    var facts = [['Lượt xem', num(d.views)], ['Lượt bấm', num(d.clicks) + (d.kpi_total ? ' / ' + num(d.kpi_total) : '')], ['Tỉ lệ bấm', rate(d) || 'Chưa có'], ['Thiết bị đã xem', num(d.devices)]];
    var dl = el('dl');
    dl.className = 'figures';
    facts.forEach(function (f) { dl.append(el('div', null, [el('dt', f[0]), el('dd', f[1])])); });
    root.append(dl);
    if (!d.days.length) return root.append(el('p', 'Chưa có lượt xem nào.'));
    var body = el('tbody', null, d.days.map(function (x) { return el('tr', null, [day(x.day), num(x.views), num(x.clicks), rate(x)].map(function (t) { return el('td', t); })); }));
    root.append(el('section', null, [el('h2', 'Theo ngày'), el('table', null, [el('thead', null, [el('tr', null, ['Ngày', 'Lượt xem', 'Lượt bấm', 'Tỉ lệ bấm'].map(function (t) { return el('th', t); }))]), body])]));
  }
  function creative(d) {
    var view = window.WifiRender(root, d.document, {
      lang: 'vi', returning: false, policyUrl: 'about:blank', policyVersion: 0, onTrack: function () {},
      onAuth: function () { view.say('Bản xem trước: khách sẽ được kết nối tại đây.'); },
      onOtp: function () { return Promise.resolve({ preview: '123456', resend_s: 60 }); }
    });
  }
  fetch('/portal/v1/shared/' + encodeURIComponent(token)).then(function (r) {
    return r.json().then(function (d) {
      if (!r.ok) throw new Error(d.title || d.detail || 'Không mở được liên kết');
      document.title = d.name;
      (d.kind === 'creative' ? creative : report)(d);
    });
  }).catch(function (e) { root.textContent = e.message; });
})();
