(function () {
  'use strict';
  var ask = document.getElementById('ask'), own = document.getElementById('own');
  if (!ask && !own) return;
  var check = document.getElementById('check'), status = document.getElementById('status'), result = document.getElementById('result'), logins = document.getElementById('logins');
  var key = encodeURIComponent(document.body.dataset.network), token;
  var CHANNEL = { survey: 'khảo sát', otp: 'mã điện thoại', google: 'Google', facebook: 'Facebook', zalo: 'Zalo' }, PURPOSE = { wifi: 'cung cấp WiFi', stats: 'thống kê', marketing: 'gửi ưu đãi' };
  function say(t, bad) { status.textContent = t; status.className = bad ? 'error' : ''; }
  function post(path, body) {
    return fetch('/portal/v1/privacy' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.title); return d; }); }, function () { throw new Error('Không kết nối được. Hãy thử lại.'); });
  }
  function when(t) { return new Date(t).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }); }
  function add(tag, text, to) { var e = document.createElement(tag); e.textContent = text; (to || result).appendChild(e); return e; }
  function row(dl, k, v) { if (v) { add('dt', k, dl); add('dd', v, dl); } }

  if (ask) ask.onsubmit = function (e) {
    e.preventDefault(); say('Đang gửi mã…');
    post('/' + key + '/otp', { phone: ask.phone.value, channel: ask.channel.value }).then(function (r) {
      check.hidden = false; check.code.focus();
      say(r.preview ? 'Chế độ thử, không gửi tin nhắn thật. Mã của bạn: ' + r.preview : 'Đã gửi mã tới số của bạn.');
    }).catch(function (x) { say(x.message, true); });
  };
  if (check) check.onsubmit = function (e) {
    e.preventDefault(); say('Đang kiểm tra…');
    post('/' + key + '/verify', { phone: ask.phone.value, code: check.code.value }).then(function (r) {
      open(r, 'số này');
    }).catch(function (x) { say(x.message, true); });
  };
  function open(r, what) {
    [ask, check, logins, own].forEach(function (x) { if (x) x.hidden = true; });
    if (!r.guest) return say('Chúng tôi không lưu dữ liệu nào gắn với ' + what + '.');
    token = r.token; say(''); show(r.guest);
  }
  if (own) own.querySelector('button').onclick = function () {
    say('Đang mở…');
    post('/' + key + '/device', {}).then(function (r) { open(r, 'máy này'); }).catch(function (x) { say(x.message, true); });
  };
  if (logins) logins.onclick = function (e) {
    var p = e.target.getAttribute('data-provider');
    if (!p) return;
    say('Đang mở trang đăng nhập…');
    post('/' + key + '/social', { provider: p }).then(function (r) { location.href = r.url; }).catch(function (x) { say(x.message, true); });
  };
  var ticket = /^#social=(.+)$/.exec(location.hash);
  if (ticket) {
    history.replaceState(null, '', location.pathname);
    if (ticket[1] === 'failed') say('Chưa đăng nhập được. Hãy thử lại.', true);
    else { say('Đang kiểm tra…'); post('/' + key + '/ticket', { ticket: ticket[1] }).then(function (r) { open(r, 'tài khoản này'); }).catch(function (x) { say(x.message, true); }); }
  }
  function show(g) {
    result.hidden = false; result.textContent = '';
    var dl = add('dl', '');
    row(dl, 'Tên', g.display_name); row(dl, 'Điện thoại', g.phone); row(dl, 'Email', g.email); row(dl, 'Đăng nhập bằng', g.logins.join(', ')); row(dl, 'Giới tính', { male: 'Nam', female: 'Nữ', other: 'Khác' }[g.gender]); row(dl, 'Năm sinh', g.birth_year); row(dl, 'Sinh nhật', g.birthday);
    row(dl, 'Lần đầu', when(g.first_seen_at)); row(dl, 'Lần gần nhất', when(g.last_seen_at));
    // Năm sinh, giới tính đã có ở trên thì không lặp lại.
    g.answers.forEach(function (a) { if (a.value !== g.birth_year && a.value !== g.gender) row(dl, a.question, [].concat(a.value).join(', ')); });
    g.messages.forEach(function (m) { row(dl, 'Đã gửi tin ' + when(m.sent_at), m.name + ' (qua ' + (m.channel === 'sms' ? 'SMS' : 'Zalo') + ')'); });
    if (g.marketing_off_at) row(dl, 'Từ chối nhận tin', when(g.marketing_off_at));
    g.partners.forEach(function (p) { row(dl, 'Cho phép ' + p.partner, 'ghi nhận lượt xem, bấm quảng cáo từ ' + when(p.granted_at) + (p.withdrawn_at ? '. Đã rút ngày ' + when(p.withdrawn_at) : '')); });
    g.consents.forEach(function (c) {
      row(dl, 'Đồng ý ngày ' + when(c.granted_at), c.purposes.map(function (p) { return PURPOSE[p] || p; }).join(', ') + ' (qua ' + (CHANNEL[c.channel] || c.channel) + ', chính sách bản ' + c.policy_version + ')' + (c.withdrawn_at ? '. Đã rút ngày ' + when(c.withdrawn_at) : ''));
    });
    if (g.consents.concat(g.partners).some(function (c) { return !c.withdrawn_at; })) act('Rút đồng ý', 'withdraw', 'Đã rút đồng ý. Chúng tôi sẽ không dùng dữ liệu này để liên hệ với bạn.');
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
