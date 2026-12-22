(function () {
  'use strict';
  var ask = document.getElementById('ask');
  if (!ask) return;
  var check = document.getElementById('check'), status = document.getElementById('status'), result = document.getElementById('result');
  var key = encodeURIComponent(document.body.dataset.network), token;
  var CHANNEL = { survey: 'khảo sát', otp: 'mã điện thoại' }, PURPOSE = { wifi: 'cung cấp WiFi', stats: 'thống kê', marketing: 'gửi ưu đãi' };
  function say(t, bad) { status.textContent = t; status.className = bad ? 'error' : ''; }
  function post(path, body) {
    return fetch('/portal/v1/privacy' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.title); return d; }); }, function () { throw new Error('Không kết nối được. Hãy thử lại.'); });
  }
  function when(t) { return new Date(t).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }); }
  function add(tag, text, to) { var e = document.createElement(tag); e.textContent = text; (to || result).appendChild(e); return e; }
  function row(dl, k, v) { if (v) { add('dt', k, dl); add('dd', v, dl); } }

  ask.onsubmit = function (e) {
    e.preventDefault(); say('Đang gửi mã…');
    post('/' + key + '/otp', { phone: ask.phone.value, channel: ask.channel.value }).then(function (r) {
      check.hidden = false; check.code.focus();
      say(r.preview ? 'Chế độ thử, không gửi tin nhắn thật. Mã của bạn: ' + r.preview : 'Đã gửi mã tới số của bạn.');
    }).catch(function (x) { say(x.message, true); });
  };
  check.onsubmit = function (e) {
    e.preventDefault(); say('Đang kiểm tra…');
    post('/' + key + '/verify', { phone: ask.phone.value, code: check.code.value }).then(function (r) {
      ask.hidden = check.hidden = true;
      if (!r.guest) return say('Chúng tôi không lưu dữ liệu nào gắn với số này.');
      token = r.token; say(''); show(r.guest);
    }).catch(function (x) { say(x.message, true); });
  };
  function show(g) {
    result.hidden = false; result.textContent = '';
    var dl = add('dl', '');
    row(dl, 'Tên', g.display_name); row(dl, 'Điện thoại', g.phone); row(dl, 'Email', g.email); row(dl, 'Năm sinh', g.birth_year);
    row(dl, 'Lần đầu', when(g.first_seen_at)); row(dl, 'Lần gần nhất', when(g.last_seen_at));
    g.answers.forEach(function (a) { row(dl, a.question, [].concat(a.value).join(', ')); });
    g.consents.forEach(function (c) {
      row(dl, 'Đồng ý ngày ' + when(c.granted_at), c.purposes.map(function (p) { return PURPOSE[p] || p; }).join(', ') + ' (qua ' + (CHANNEL[c.channel] || c.channel) + ', chính sách bản ' + c.policy_version + ')' + (c.withdrawn_at ? '. Đã rút ngày ' + when(c.withdrawn_at) : ''));
    });
    if (g.consents.some(function (c) { return !c.withdrawn_at; })) act('Rút đồng ý', 'withdraw', 'Đã rút đồng ý. Chúng tôi sẽ không dùng dữ liệu này để liên hệ với bạn.');
    act('Xóa dữ liệu của tôi', 'delete', 'Đã xóa dữ liệu cá nhân của bạn.');
  }
  function act(label, action, done) {
    var b = add('button', label), armed = false;
    b.type = 'button'; b.className = action === 'delete' ? 'danger' : 'plain';
    b.onclick = function () {
      if (action === 'delete' && !armed) { armed = true; b.textContent = 'Bấm lần nữa để xóa, không khôi phục được'; return; }
      b.disabled = true;
      post('/act', { token: token, action: action }).then(function () { result.hidden = true; say(done); }).catch(function (x) { b.disabled = false; say(x.message, true); });
    };
  }
})();
